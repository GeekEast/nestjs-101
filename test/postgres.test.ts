import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { clinic } from './clinic';
import { api, isolatedDatabase } from './support';
import { createHmac } from 'node:crypto';
import { CheckoutService, SandboxGateway, reconcile } from '@careflow/api';

test('reconciliation detects drift without repairing it or classifying backlog as corruption', async (t) => {
  const { db, register, http, slot } = await clinic(t, 'postgres');
  const doctor = (await http.get('/practitioners')).body[0];
  const slotId = await slot({ id: doctor.id, headers: {} });
  const { body } = await http
    .post('/appointments')
    .send({ patientId: (await register()).id, slotId })
    .expect(201);
  assert.deepEqual(await reconcile(db), { appointments: 1, events: 1, pending: 1, issues: [] });
  await db.query('UPDATE appointments SET version=2');
  for (let i = 0; i < 2; i++)
    assert.deepEqual((await reconcile(db)).issues, [{ id: body.id, issue: 'snapshot drift' }]);
});

test('[SCH-003 EVT-001] patient discovers, books, moves and cancels a visit over HTTP', async (t) => {
  const { app, staff, patient, slot } = await clinic(t, 'secure');
  await app.listen(0, '127.0.0.1');
  const http = request(await app.getUrl());
  const p = await patient();
  const doctor = await staff('doctor');
  const first = await slot(doctor);
  const later = await slot(doctor, '2099-01-01T09:30:00Z');
  const available = async () =>
    (await http.get('/slots').set(p.headers).expect(200)).body.map((s: { id: string }) => s.id);
  assert.deepEqual(await available(), [first, later]);
  const { body } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ patientId: p.id, slotId: first })
    .expect(201);
  const path = '/appointments/' + body.id;
  assert.deepEqual(await available(), [later]);
  await http
    .post(path + '/reschedule')
    .set(p.headers)
    .send({ slotId: later })
    .expect(201);
  assert.deepEqual(await available(), [first]);
  await http
    .post(path + '/cancel')
    .set(p.headers)
    .expect(201);
  assert.deepEqual(await available(), [first, later]);
  const history = (await http.get(path).set(p.headers).expect(200)).body;
  assert.equal(history.state.status, 'cancelled');
  assert.equal(history.state.version, 3);
  assert.deepEqual(
    history.events.map((e: { kind: string }) => e.kind),
    ['booked', 'rescheduled', 'cancelled'],
  );
});

test('[SCH-001 SCH-003 EVT-002] one booking wins, one cancellation releases, failed outbox rolls back', async (t) => {
  const { db, config, cleanups, http, register, slot } = await clinic(t, 'postgres');
  assert.deepEqual(await db.runMigrations(), []);
  const other = await api(config);
  cleanups.push(() => other.close());
  const peer = request(other.getHttpServer());
  const docs = await http.get('/docs-json').expect(200);
  assert.ok(docs.body.paths['/appointments']);
  assert.ok(!docs.body.paths['/auth/token']);
  const docsList = await http.get('/practitioners?limit=1').expect(200);
  assert.equal(docsList.body.length, 1);
  assert.ok(!('password' in docsList.body[0]));
  await http.get('/slots?limit=101').expect(400);
  const doctor = { id: docsList.body[0].id, headers: {} };
  const slotId = await slot(doctor);
  const people = await Promise.all(Array.from({ length: 8 }, () => register()));
  const attempts = await Promise.all(
    people.map((p, i) =>
      (i % 2 ? http : peer)
        .post('/appointments')
        .set('accept-language', 'en-AU')
        .send({ patientId: p.id, slotId }),
    ),
  );
  assert.deepEqual(
    attempts.map((x) => x.status).sort(),
    [201, 409, 409, 409, 409, 409, 409, 409],
  );
  const lost = attempts.find((x) => x.status === 409)!;
  assert.equal(lost.headers['content-language'], 'en-AU');
  assert.equal(lost.body.message, 'This time slot is already booked');
  assert.equal(lost.body.code, 'occupied');
  const fallback = await http
    .post('/appointments')
    .set('accept-language', 'es-MX')
    .send({ patientId: people[0].id, slotId })
    .expect(409);
  assert.equal(fallback.headers['content-language'], 'en');
  assert.equal(fallback.body.message, 'Time already booked');
  assert.equal(fallback.body.code, lost.body.code);
  assert.equal(lost.body.requestId, lost.headers['x-request-id']);
  const booked = attempts.find((x) => x.status === 201)!;
  assert.match(booked.headers['server-timing'], /handler/);
  const path = '/appointments/' + booked.body.id;
  assert.deepEqual((await http.get('/slots')).body, []);
  const cancel = await Promise.all([http.post(path + '/cancel'), peer.post(path + '/cancel')]);
  assert.deepEqual(cancel.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await http.get('/slots')).body.length, 1);
  await db.query('ALTER TABLE outbox ADD CONSTRAINT fault CHECK(false) NOT VALID');
  await http.post('/appointments').send({ patientId: people[0].id, slotId }).expect(500);
  for (const [table, count] of [
    ['facts', 2],
    ['outbox', 2],
    ['appointments', 1],
    ['charts', 1],
    ['audit', 2],
  ]) {
    assert.equal((await db.query('SELECT * FROM ' + table)).length, count);
  }
});

test('[SCH-002] two API instances cannot book the same patient at the same instant', async (t) => {
  const { config, cleanups, db, http, patient, staff, slot } = await clinic(t, 'secure');
  const other = await api(config);
  cleanups.push(() => other.close());
  const peer = request(other.getHttpServer());
  const p = await patient();
  const first = await slot(await staff('doctor'));
  const second = await slot(await staff('second'));
  const attempts = await Promise.all([
    http.post('/appointments').set(p.headers).send({ patientId: p.id, slotId: first }),
    peer.post('/appointments').set(p.headers).send({ patientId: p.id, slotId: second }),
  ]);
  assert.deepEqual(attempts.map((response) => response.status).sort(), [201, 409]);
  assert.deepEqual(await reconcile(db), { appointments: 1, events: 1, pending: 1, issues: [] });
});

test('[SCH-006 EVT-002] two replicas cannot move the same reviewed appointment twice', async (t) => {
  const { http, patient, staff, slot, db, cleanups, config } = await clinic(t, 'secure');
  const other = await api(config);
  cleanups.push(() => other.close());
  const peer = request(other.getHttpServer());
  const owner = await patient();
  const doctor = await staff('doctor');
  const original = await slot(doctor);
  const a = await slot(doctor, '2099-01-01T09:30:00Z');
  const b = await slot(doctor, '2099-01-01T10:00:00Z');
  const { body: booked } = await http
    .post('/appointments')
    .set(owner.headers)
    .send({ slotId: original, patientId: owner.id })
    .expect(201);
  const path = '/appointments/' + booked.id + '/reschedule';
  for (const expectedVersion of [0, -1, 1.5, '1', null]) {
    await http.post(path).set(owner.headers).send({ slotId: a, expectedVersion }).expect(400);
  }
  await http
    .post(path)
    .set((await patient()).headers)
    .send({ slotId: a, expectedVersion: 999 })
    .expect(404);
  const results = await Promise.all([
    http.post(path).set(owner.headers).send({ slotId: a, expectedVersion: booked.version }),
    peer.post(path).set(owner.headers).send({ slotId: b, expectedVersion: booked.version }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  assert.equal(results.find((r) => r.status === 409)!.body.code, 'stale');
  const winner = results.find((r) => r.status === 201)!.body;
  assert.equal(winner.id, booked.id);
  assert.equal(winner.version, 2);
  assert.equal(winner.doctorId, doctor.id);
  const current = await peer
    .get('/appointments/' + booked.id)
    .set(owner.headers)
    .expect(200);
  assert.deepEqual(current.body.state, winner);
  assert.deepEqual(
    current.body.events.map((e: { kind: string }) => e.kind),
    ['booked', 'rescheduled'],
  );
  assert.deepEqual(await reconcile(db), { appointments: 1, events: 2, pending: 2, issues: [] });
  const audit = await db.query('SELECT action FROM audit WHERE target=$1 ORDER BY seq', [
    booked.id,
  ]);
  assert.deepEqual(audit, [{ action: 'booked' }, { action: 'rescheduled' }]);
  const free = await http.get('/slots').set(owner.headers).expect(200);
  assert.deepEqual(
    free.body.map((s: { id: string }) => s.id),
    [original, winner.slotId === a ? b : a],
  );
});

test('[SCH-002] patient time conflicts across practitioners and moves preserve history', async (t) => {
  const { http, patient, staff, slot } = await clinic(t, 'secure');
  const p = await patient();
  const a = await staff('doctor'),
    b = await staff('second');
  const s1 = await slot(a),
    s2 = await slot(b),
    s3 = await slot(a, '2099-01-01T09:30:00Z');
  const book = (slotId: string) =>
    http.post('/appointments').set(p.headers).send({ patientId: p.id, slotId });
  const first = await book(s1).expect(201);
  await book(s2).expect(409);
  const path = '/appointments/' + first.body.id;
  await http
    .post(path + '/reschedule')
    .set(p.headers)
    .send({ slotId: s2 })
    .expect(409);
  await http
    .post(path + '/reschedule')
    .set(p.headers)
    .send({ slotId: s3 })
    .expect(201);
  const { body } = await http.get(path).set(p.headers).expect(200);
  assert.equal(body.state.slotId, s3);
  assert.equal(body.events.length, 2);
  await book(s2).expect(201);
});

test('[IAM-001] clinic headers cannot elevate and session logout revokes the cookie', async (t) => {
  const { app, http, staff, patient, config, slot } = await clinic(t, 'clinics');
  await http.get('/slots').expect(401);
  await http.get('/slots').set('Authorization', 'Bearer bad').expect(401);
  const desk = request.agent(app.getHttpServer());
  const login = await desk
    .post('/auth/session')
    .send({ handle: 'desk', password: config.passwords.desk })
    .expect(201);
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  const p = await patient(),
    south = await patient('south');
  const d = await staff('doctor');
  const slotId = await slot(d);
  await http.get('/slots').set(p.headers).set('x-clinic', 'south').expect(403);
  await http
    .post('/appointments')
    .set(south.headers)
    .send({ patientId: south.id, slotId })
    .expect(404);
  await http
    .post('/appointments')
    .set(p.headers)
    .send({ patientId: south.id, slotId })
    .expect(403);
  const path = '/patients/' + p.id + '/profile';
  await desk.get(path).expect(403);
  await desk.get('/audit').expect(403);
  await desk.get('/practitioners').expect(200);
  await desk.delete('/auth/session').expect(204);
  await http.get('/slots').set('Cookie', cookie).expect(401);
  assert.equal(
    (await http.get(path).set(p.headers).expect(200)).body.profile.history,
    'private',
  );
});

test('[WRM-002 WRM-003] release and reschedule invalidate calls without changing appointment identity', async (t) => {
  const { http, staff, patient, slot } = await clinic(t, 'care');
  const doctor = await staff('doctor'),
    p = await patient();
  const slotId = await slot(doctor, '2099-02-01T00:00:00Z');
  const { body } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ slotId, patientId: p.id })
    .expect(201);
  const path = '/appointments/' + body.id;
  const enter = (expectedVersion: number) =>
    http
      .post(path + '/check-in')
      .set(p.headers)
      .send({ expectedVersion });
  const call = (arrival: object) =>
    http
      .post(path + '/call')
      .set(doctor.headers)
      .send(arrival);
  await http
    .post(path + '/check-in')
    .set(p.headers)
    .send({})
    .expect(400);
  const first = (await enter(1).expect(201)).body;
  await http
    .post(path + '/leave')
    .set(doctor.headers)
    .send(first)
    .expect(409);
  await call(first).expect(201);
  await http
    .post(path + '/leave')
    .set(doctor.headers)
    .send(first)
    .expect(201);
  const second = (await enter(1).expect(201)).body;
  assert.notEqual(first.arrivalId, second.arrivalId);
  await call(second).expect(201);
  await http
    .post(path + '/reschedule')
    .set(p.headers)
    .send({ slotId: await slot(doctor, '2099-02-02T00:00:00Z'), expectedVersion: 1 })
    .expect(201);
  await http.get('/consultation-room').set(doctor.headers).expect(200, []);
  await enter(1).expect(409);
  const fresh = (await enter(2).expect(201)).body;
  await call(second).expect(409);
  await call(fresh).expect(201);
  await http
    .post(path + '/start')
    .query(second)
    .set(doctor.headers)
    .expect(409);
  const history = (await http.get(path).set(p.headers).expect(200)).body;
  assert.equal(history.state.version, 2);
  assert.equal(history.events.length, 2);
});

test('[WRM-002 WRM-003] a reviewed arrival belongs to one patient and one assigned clinician across replicas', async (t) => {
  const { http, staff, patient, slot, db, config, cleanups } = await clinic(t, 'care');
  const replica = await api(config);
  cleanups.push(() => replica.close());
  const peer = request(replica.getHttpServer());
  const doctor = await staff('doctor'),
    other = await staff('second');
  const a = await patient(),
    b = await patient();
  const book = async (p: typeof a, day: number) => {
    const slotId = await slot(doctor, '2099-01-0' + day + 'T09:00:00Z');
    return (
      await http
        .post('/appointments')
        .set(p.headers)
        .send({ slotId, patientId: p.id })
        .expect(201)
    ).body.id as string;
  };
  const first = await book(a, 1),
    second = await book(b, 2),
    another = await book(a, 3);
  const path = (id: string) => '/appointments/' + id;
  const enter = (id: string, p = a, version = 1, client = http) =>
    client
      .post(path(id) + '/check-in')
      .set(p.headers)
      .send({ expectedVersion: version });
  const room = async (p: typeof a) =>
    (await peer.get('/consultation-room').set(p.headers).expect(200)).body;
  await enter(first, b).expect(404);
  await enter(first, doctor).expect(403);
  await enter(first, a, 2).expect(409);
  await http
    .post(path(first) + '/start')
    .set(doctor.headers)
    .expect(409);
  await Promise.all([enter(first).expect(201), enter(first, a, 1, peer).expect(201)]);
  await enter(another).expect(409);
  await enter(second, b).expect(201);
  assert.deepEqual(await room(other), []);
  assert.deepEqual(await room(await staff('doctor', 'south')), []);
  assert.equal((await room(a)).length, 1);
  const queue = await room(doctor);
  assert.deepEqual(
    queue.map((x: { id: string }) => x.id),
    [first, second],
  );
  const action = (id: string, verb: string, arrivalId: string, who = doctor, client = http) =>
    client
      .post(path(id) + '/' + verb)
      .set(who.headers)
      .send({ arrivalId });
  const old = queue[0].arrivalId;
  await action(first, 'call', old, other).expect(404);
  await action(first, 'call', old, a).expect(403);
  await action(first, 'leave', old, a).expect(201);
  await enter(first).expect(201);
  await action(first, 'call', old).expect(409);
  const arrival = (await room(a))[0].arrivalId;
  const calls = await Promise.all([
    action(first, 'call', arrival),
    action(second, 'call', queue[1].arrivalId, doctor, peer),
  ]);
  assert.deepEqual(calls.map((r) => r.status).sort(), [201, 409]);
  const active = (await room(doctor))[0];
  assert.equal(active.phase, 'called');
  const waiting = active.id === first ? second : first;
  await http
    .post(path(active.id) + '/start')
    .set(doctor.headers)
    .query({ arrivalId: old })
    .expect(409);
  await http
    .post(path(active.id) + '/start')
    .set(doctor.headers)
    .query({ arrivalId: active.arrivalId })
    .expect(201);
  await action(active.id, 'leave', active.arrivalId, active.id === first ? a : b).expect(409);
  await action(waiting, 'call', waiting === first ? arrival : queue[1].arrivalId).expect(409);
  assert.equal((await room(doctor))[0].phase, 'in_progress');
  await http
    .post(path(active.id) + '/complete')
    .set(doctor.headers)
    .expect(422);
  await http
    .post(path(active.id) + '/notes')
    .set(doctor.headers)
    .send({ notes: 'Synthetic test note' })
    .expect(201);
  assert.ok(!JSON.stringify(await room(doctor)).includes('Synthetic test note'));
  await http
    .post(path(active.id) + '/complete')
    .set(doctor.headers)
    .expect(201);
  assert.equal((await room(doctor)).length, 1);
  await http
    .post(path(waiting) + '/cancel')
    .set(waiting === first ? a.headers : b.headers)
    .expect(201);
  assert.deepEqual(await room(doctor), []);
  assert.equal((await db.query("SELECT * FROM audit WHERE action='room.check-in'")).length, 3);
  assert.equal((await db.query('SELECT * FROM invoices')).length, 1);
});

test('[CLN-004 IAM-002] intake drafts stay private and the last submission freezes at start across replicas', async (t) => {
  const { http, config, cleanups, db, staff, patient, slot } = await clinic(t, 'care');
  const replica = await api(config);
  cleanups.push(() => replica.close());
  const peer = request(replica.getHttpServer());
  const doctor = await staff('doctor'),
    p = await patient(),
    other = await patient();
  const { body } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ patientId: p.id, slotId: await slot(doctor) })
    .expect(201);
  const path = '/appointments/' + body.id;
  const intake = path + '/intake';
  const answers = {
    reason: 'Visit preparation',
    symptoms: 'Synthetic details',
    duration: 'Two days',
    medications: 'Sample only',
    allergies: '',
  };
  const submit = { ...answers, action: 'submit', expectedRevision: 0 };
  const read = async () => (await http.get(intake).set(p.headers).expect(200)).body;
  const save = (data: object, client = http) => client.post(intake).set(p.headers).send(data);
  const chart = async (who: typeof p) =>
    (
      await http
        .get(path + '/chart')
        .set(who.headers)
        .expect(200)
    ).body;
  const schedule = async () =>
    (await peer.get('/appointments?status=scheduled').set(p.headers).expect(200)).body[0];
  assert.deepEqual(await read(), { revision: 0 });
  for (const denied of [other, await patient('south')]) {
    await http.get(intake).set(denied.headers).expect(404);
    await http.post(intake).set(denied.headers).send(submit).expect(404);
  }
  for (const denied of [doctor, await staff('admin')]) {
    await http.get(intake).set(denied.headers).expect(403);
    await http.post(intake).set(denied.headers).send(submit).expect(403);
  }
  for (const invalid of [
    { duration: null },
    { reason: 'x'.repeat(121) },
    { expectedRevision: -1 },
    { action: 'publish' },
    { draft: answers },
  ]) {
    await save({ ...submit, ...invalid }).expect(400);
  }
  await save({ ...submit, reason: '  ' }).expect(422);
  const draft = { ...submit, action: 'draft', reason: 'Private draft' };
  const writes = await Promise.all([save(draft), save(draft, peer)]);
  assert.deepEqual(writes.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await read()).draft.reason, draft.reason);
  assert.equal((await schedule()).intakeStatus, 'draft');
  assert.equal((await chart(doctor)).intake, undefined);
  await save(submit).expect(409);
  await save({ ...submit, expectedRevision: 1 }).expect(201);
  assert.equal((await schedule()).intakeStatus, 'submitted');
  await http
    .post(path + '/reschedule')
    .set(p.headers)
    .send({ expectedVersion: 1, slotId: await slot(doctor, '2099-01-04T09:00:00Z') })
    .expect(201);
  await save({ ...draft, expectedRevision: 2 }).expect(201);
  const expected = { ...answers, revision: 2 };
  assert.deepEqual((await chart(doctor)).intake, expected);
  for (const denied of [await staff('second'), other, await staff('doctor', 'south')])
    await http
      .get(path + '/chart')
      .set(denied.headers)
      .expect(404);
  const arrival = await http
    .post(path + '/check-in')
    .set(p.headers)
    .send({ expectedVersion: 2 })
    .expect(201);
  const room = (await http.get('/consultation-room').set(doctor.headers).expect(200)).body;
  assert.equal(room[0].reason, answers.reason);
  assert.equal(room[0].intakeRevision, 2);
  assert.doesNotMatch(JSON.stringify(room), /Private draft|Synthetic details/);
  await http
    .post(path + '/call')
    .set(doctor.headers)
    .send(arrival.body)
    .expect(201);
  const [start, update] = await Promise.all([
    http.post(path + '/start').set(doctor.headers),
    save({ ...submit, reason: 'Updated reason', expectedRevision: 3 }, peer),
  ]);
  assert.equal(start.status, 201);
  assert.ok([201, 409].includes(update.status));
  const frozen =
    update.status === 201 ? { ...answers, reason: 'Updated reason', revision: 4 } : expected;
  await save({ ...submit, expectedRevision: update.status === 201 ? 4 : 3 }).expect(409);
  await http.get(intake).set(p.headers).expect(409);
  assert.deepEqual((await chart(doctor)).intake, frozen);
  assert.equal(
    (
      await db.query('SELECT intake FROM charts WHERE clinic=$1 AND "appointmentId"=$2', [
        'north',
        body.id,
      ])
    )[0].intake.draft,
    undefined,
  );
  await http
    .post(path + '/notes')
    .set(doctor.headers)
    .send({ notes: 'Internal only', summary: 'Visit summary', expectedRevision: 0 })
    .expect(201);
  await http
    .post(path + '/complete')
    .query({ expectedRevision: 1 })
    .set(doctor.headers)
    .expect(201);
  await save({ ...submit, expectedRevision: 4 }).expect(409);
  for (const who of [p, doctor]) assert.deepEqual((await chart(who)).intake, frozen);
  const records = await db.query("SELECT action FROM audit WHERE action LIKE 'intake.%'");
  assert.equal(
    records.filter((r: { action: string }) => r.action === 'intake.draft').length,
    2,
  );
  for (const table of ['facts', 'outbox', 'audit']) {
    assert.doesNotMatch(
      JSON.stringify(await db.query('SELECT * FROM ' + table)),
      /Private draft|Synthetic details|Visit preparation|Updated reason/,
    );
  }
  assert.equal((await db.query('SELECT * FROM outbox')).length, 4);
});

test('[CLN-004] cancelling a visit discards private edits and prevents later submission', async (t) => {
  const { http, staff, patient, slot, db } = await clinic(t, 'care');
  const p = await patient();
  const { body } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ patientId: p.id, slotId: await slot(await staff('doctor')) })
    .expect(201);
  const path = '/appointments/' + body.id;
  const draft = {
    action: 'draft',
    reason: 'Only a draft',
    symptoms: '',
    duration: '',
    allergies: '',
    medications: '',
    expectedRevision: 0,
  };
  await http
    .post(path + '/intake')
    .set(p.headers)
    .send(draft)
    .expect(201);
  await http
    .post(path + '/cancel')
    .set(p.headers)
    .expect(201);
  await http
    .post(path + '/intake')
    .set(p.headers)
    .send({ ...draft, action: 'submit', expectedRevision: 1 })
    .expect(409);
  assert.deepEqual((await db.query('SELECT intake FROM charts'))[0].intake, { revision: 1 });
});

test('[CLN-003 IAM-002 CLN-002] publish the reviewed summary once and scope history to participants', async (t) => {
  const { http, staff, patient, slot, db, config, cleanups } = await clinic(t, 'care');
  const replica = await api(config);
  cleanups.push(() => replica.close());
  const peer = request(replica.getHttpServer());
  const doctor = await staff('doctor'),
    p = await patient(),
    stranger = await patient();
  const second = await staff('second'),
    south = await staff('doctor', 'south');
  const list = async (who: typeof p, query = {}) =>
    (await peer.get('/visits').query(query).set(who.headers).expect(200)).body;
  await http
    .get('/visits')
    .set((await staff('admin')).headers)
    .expect(403);
  await http.get('/visits?limit=101').set(p.headers).expect(400);
  const ids: string[] = [];
  for (const date of ['2099-01-07T00:00:00Z', '2099-01-06T00:00:00Z']) {
    const slotId = await slot(doctor, date);
    const { body } = await http
      .post('/appointments')
      .set(p.headers)
      .send({ slotId, patientId: p.id })
      .expect(201);
    const path = '/appointments/' + body.id;
    const arrival = await http
      .post(path + '/check-in')
      .set(p.headers)
      .send({ expectedVersion: 1 })
      .expect(201);
    await http
      .post(path + '/call')
      .set(doctor.headers)
      .send(arrival.body)
      .expect(201);
    await http
      .post(path + '/start')
      .set(doctor.headers)
      .expect(201);
    const read = async (who: typeof p) =>
      (
        await peer
          .get(path + '/chart')
          .set(who.headers)
          .expect(200)
      ).body;
    const save = (data: object, client = http) =>
      client
        .post(path + '/notes')
        .set(doctor.headers)
        .send(data);
    const complete = (expectedRevision: number) =>
      http
        .post(path + '/complete')
        .set(doctor.headers)
        .query({ expectedRevision });
    const draft = {
      notes: 'Internal only',
      summary: 'Shared text',
      followUp: 'Next action',
      expectedRevision: 1,
    };
    await save({ ...draft, summary: null }).expect(400);
    await save({ notes: draft.notes, summary: ' ', expectedRevision: 0 }).expect(201);
    await complete(1).expect(422);
    const writes = await Promise.all([save(draft), save(draft, peer)]);
    assert.deepEqual(writes.map((r) => r.status).sort(), [201, 409]);
    assert.equal((await read(doctor)).revision, 2);
    await complete(1).expect(409);
    await http
      .post(path + '/complete')
      .set(doctor.headers)
      .expect(409);
    await save({ notes: 'Old client' }).expect(409);
    assert.deepEqual(await read(p), { notes: '', documents: [], prescription: 'none' });
    assert.equal((await list(p)).length, ids.length);
    await complete(2).expect(201);
    ids.unshift(body.id);
    const shared = await read(p);
    assert.deepEqual(shared, {
      notes: '',
      documents: [],
      prescription: 'none',
      summary: draft.summary,
      followUp: draft.followUp,
    });
    assert.equal((await read(doctor)).notes, draft.notes);
    await save({ ...draft, summary: 'After closure', expectedRevision: 2 }).expect(409);
    assert.deepEqual(await read(p), shared);
    for (const denied of [second, stranger, south]) {
      await peer
        .get(path + '/chart')
        .set(denied.headers)
        .expect(404);
      assert.deepEqual(await list(denied), []);
    }
  }
  for (const who of [p, doctor]) {
    const rows = await list(who);
    assert.deepEqual(
      rows.map((r: { id: string }) => r.id),
      ids,
    );
    assert.equal(rows[0].status, 'completed');
    assert.equal(
      rows[0].name,
      who === p
        ? 'Dr Mia Chen'
        : (await db.query('SELECT name FROM members WHERE id=$1', [p.id]))[0].name,
    );
    assert.equal((await list(who, { limit: 1, offset: 1 }))[0].id, ids[1]);
    assert.doesNotMatch(JSON.stringify(rows), /Shared text|Internal only|Next action/);
  }
  for (const table of ['audit', 'facts', 'outbox']) {
    assert.doesNotMatch(
      JSON.stringify(await db.query('SELECT * FROM ' + table)),
      /Shared text|Internal only|Next action/,
    );
  }
  assert.equal((await db.query('SELECT * FROM invoices')).length, 2);
});

test('[CLN-005 CLN-002 IAM-002] one simulated prescription request and one final decision across replicas', async (t) => {
  const { http, config, cleanups, staff, patient, slot, db } = await clinic(t, 'care');
  const replica = await api(config);
  cleanups.push(() => replica.close());
  const peer = request(replica.getHttpServer());
  const p = await patient(),
    doctor = await staff('doctor'),
    second = await staff('second');
  const { body } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ patientId: p.id, slotId: await slot(doctor) })
    .expect(201);
  const path = '/appointments/' + body.id;
  const ask = (client = http, who = p) => client.post(path + '/prescription').set(who.headers);
  const decide = (decision: string, client = http, who = doctor) =>
    client
      .post(path + '/prescription/decision')
      .set(who.headers)
      .send({ decision });
  const room = async (who: typeof p) =>
    (await peer.get('/consultation-room').set(who.headers).expect(200)).body;
  const read = async (who: typeof p) =>
    (
      await peer
        .get(path + '/chart')
        .set(who.headers)
        .expect(200)
    ).body;
  const arrival = await http
    .post(path + '/check-in')
    .set(p.headers)
    .send({ expectedVersion: 1 })
    .expect(201);
  await http
    .post(path + '/call')
    .set(doctor.headers)
    .send(arrival.body)
    .expect(201);
  assert.equal((await room(p))[0].prescription, undefined);
  await ask().expect(409);
  await http
    .post(path + '/start')
    .set(doctor.headers)
    .expect(201);
  assert.equal((await room(p))[0].prescription, 'none');
  await http
    .post(path + '/notes')
    .set(doctor.headers)
    .send({ notes: 'Clinician secret', summary: 'Unpublished summary', expectedRevision: 0 })
    .expect(201);
  await decide('approved').expect(409);
  await ask(peer, doctor).expect(403);
  await ask(peer, await patient()).expect(404);
  await ask(peer, await patient('south')).expect(404);
  const attempts = await Promise.all([ask(), ask(peer)]);
  assert.deepEqual(attempts.map((a) => a.status).sort(), [201, 409]);
  assert.deepEqual(attempts.find((a) => a.status === 201)?.body, {
    notes: '',
    documents: [],
    prescription: 'pending',
  });
  await decide('approved', peer, p).expect(403);
  await decide('approved', peer, second).expect(404);
  await decide('approved', peer, await staff('doctor', 'south')).expect(404);
  await decide('pending').expect(400);
  assert.deepEqual(await room(second), []);
  for (const viewer of [p, doctor]) {
    const [active] = await room(viewer);
    assert.equal(active.prescription, 'pending');
    assert.doesNotMatch(JSON.stringify(active), /Clinician secret|Unpublished summary/);
  }
  const close = () =>
    http
      .post(path + '/complete')
      .query({ expectedRevision: 1 })
      .set(doctor.headers);
  await close().expect(422);
  const decisions = await Promise.all([decide('approved'), decide('declined', peer)]);
  assert.deepEqual(decisions.map((d) => d.status).sort(), [201, 409]);
  const final = decisions[0].status === 201 ? 'approved' : 'declined';
  assert.equal((await room(p))[0].prescription, final);
  assert.equal((await read(doctor)).revision, 1);
  await ask().expect(409);
  await decide('approved').expect(409);
  await close().expect(201);
  await ask().expect(409);
  await decide('declined').expect(409);
  for (const viewer of [p, doctor]) assert.equal((await read(viewer)).prescription, final);
  const actions = await db.query(
    "SELECT action FROM audit WHERE target=$1 AND action LIKE 'prescription.%' ORDER BY seq",
    [body.id],
  );
  assert.deepEqual(
    actions.map((row: { action: string }) => row.action),
    ['prescription.request', 'prescription.decide'],
  );
  assert.doesNotMatch(
    JSON.stringify(await db.query('SELECT payload FROM facts')),
    /prescription|Clinician secret/,
  );
});

test('[BIL-003 BIL-001 IAM-002] patient card retries across replicas settle one owned invoice once', async (t) => {
  const { http, db, config, cleanups, patient, staff, slot } = await clinic(t, 'care');
  const replica = await api(config);
  cleanups.push(() => replica.close());
  const peer = request(replica.getHttpServer());
  const owner = await patient();
  const other = await patient();
  const south = await patient('south');
  const doctor = await staff('doctor');
  const admin = await staff('admin');
  const list = (who = owner) => http.get('/invoices').set(who.headers);
  await http.get('/invoices').expect(401);
  await list(doctor).expect(403);
  await list().query({ limit: 101 }).expect(400);
  const { body } = await http
    .post('/appointments')
    .set(owner.headers)
    .send({ patientId: owner.id, slotId: await slot(doctor) })
    .expect(201);
  const path = '/appointments/' + body.id;
  const invoice = '/invoices/' + body.id;
  const pay = (client = http, who = owner) =>
    client.post(invoice + '/simulate-payment').set(who.headers);
  const card = { channel: 'card' };
  await list().expect(200, []);
  await pay().send(card).expect(404);
  const arrival = await http
    .post(path + '/check-in')
    .set(owner.headers)
    .send({ expectedVersion: 1 })
    .expect(201);
  await http
    .post(path + '/call')
    .set(doctor.headers)
    .send(arrival.body)
    .expect(201);
  await http
    .post(path + '/start')
    .set(doctor.headers)
    .expect(201);
  await http
    .post(path + '/notes')
    .set(doctor.headers)
    .send({ notes: 'Private' })
    .expect(201);
  await http
    .post(path + '/complete')
    .set(doctor.headers)
    .expect(201);
  const [row] = (await list().expect(200)).body;
  assert.deepEqual(row, {
    appointmentId: body.id,
    clinician: 'Dr Mia Chen',
    startsAt: '2099-01-01T09:00:00.000Z',
    cents: 8000,
    status: 'pending',
    channel: null,
  });
  await list().query({ offset: 1 }).expect(200, []);
  for (const unauthorized of [other, south]) {
    await list(unauthorized).expect(200, []);
    await pay(http, unauthorized).send(card).expect(404);
  }
  await pay(http, doctor).send(card).expect(403);
  await pay()
    .send({ ...card, cents: 1 })
    .expect(400);
  await pay().send({ channel: 'medicare' }).expect(400);
  await http
    .post(invoice + '/pay')
    .set(owner.headers)
    .send(card)
    .expect(403);
  await db.query(
    "ALTER TABLE audit ADD CONSTRAINT reject_payment CHECK(action <> 'payment.simulate')",
  );
  await pay().send(card).expect(500);
  await list().expect(200, [row]);
  await db.query('ALTER TABLE audit DROP CONSTRAINT reject_payment');
  const payNow = (client = http, who = owner) =>
    client.post(invoice + '/payment').set(who.headers);
  for (const stranger of [other, south]) await payNow(http, stranger).expect(404);
  await payNow(http, doctor).expect(403);
  await payNow().send({ cents: 1 }).expect(400);
  await Promise.all([
    payNow().expect(200, { status: 'paid' }),
    payNow(peer).expect(200, { status: 'paid' }),
  ]);
  await pay().send(card).expect(204);
  await list().expect(200, [{ ...row, ...card, status: 'paid' }]);
  await http
    .post(invoice + '/refund')
    .set(owner.headers)
    .expect(403);
  await http
    .post(invoice + '/refund')
    .set(admin.headers)
    .expect(201);
  await pay(peer).send(card).expect(409);
  await list().expect(200, [{ ...row, ...card, status: 'refunded' }]);
  assert.deepEqual(
    await db.query("SELECT actor_id FROM audit WHERE target=$1 AND action='payment.simulate'", [
      body.id,
    ]),
    [{ actor_id: owner.id }],
  );
});

test('[CLN-001 CLN-002 BIL-001 BIL-002 IAM-002] assignment, closure, invoice and chart boundaries', async (t) => {
  const { http, db, patient, staff, slot } = await clinic(t, 'care');
  for (const [site, cents] of [
    ['north', 8000],
    ['south', 6500],
    ['north', 8000],
  ] as const) {
    const p = await patient(site);
    const doctor = await staff('doctor', site);
    const second = await staff('second', site);
    const admin = await staff('admin', site);
    const slotId = await slot(
      doctor,
      site === 'north' && (await db.query("SELECT * FROM slots WHERE clinic='north'")).length
        ? '2099-01-02T09:00:00Z'
        : undefined,
    );
    const { body } = await http
      .post('/appointments')
      .set(p.headers)
      .send({ slotId, patientId: p.id })
      .expect(201);
    const path = '/appointments/' + body.id;
    const post = (suffix: string, headers = doctor.headers) =>
      http.post(path + '/' + suffix).set(headers);
    const profile = '/patients/' + p.id + '/profile';
    await http.get(profile).set(doctor.headers).expect(403);
    await post('start', second.headers).expect(404);
    await post('start', p.headers).expect(403);
    const arrival = await post('check-in', p.headers).send({ expectedVersion: 1 }).expect(201);
    await post('call').send({ arrivalId: arrival.body.arrivalId }).expect(201);
    await post('start').expect(201);
    await http.get(profile).set(doctor.headers).expect(200);
    await http
      .get(path + '/chart')
      .set(admin.headers)
      .expect(403);
    await http
      .get(path + '/chart')
      .set(second.headers)
      .expect(404);
    await post('complete').expect(422);
    await post('notes').send({ notes: 'confidential' }).expect(201);
    const requestResult = await post('prescription', p.headers).expect(201);
    assert.equal(requestResult.body.notes, '');
    assert.equal(
      (
        await http
          .get(path + '/chart')
          .set(p.headers)
          .expect(200)
      ).body.notes,
      '',
    );
    await post('complete').expect(422);
    await post('prescription/decision').send({ decision: 'declined' }).expect(201);
    await post('documents').send({ type: 'referral' }).expect(201);
    await post('complete', second.headers).expect(404);
    await post('complete', p.headers).expect(403);
    assert.deepEqual(
      (await Promise.all([post('complete'), post('complete')])).map((r) => r.status).sort(),
      [201, 409],
    );
    await post('notes').send({ notes: 'late' }).expect(409);
    const invoice = '/invoices/' + body.id;
    assert.equal((await http.get(invoice).set(p.headers).expect(200)).body.cents, cents);
    const pay = () =>
      http
        .post(invoice + '/pay')
        .set(admin.headers)
        .send({ channel: 'medicare' });
    const refund = () => http.post(invoice + '/refund').set(admin.headers);
    await refund().expect(409);
    await http
      .post(invoice + '/refund')
      .set(p.headers)
      .expect(403);
    assert.deepEqual(
      (await Promise.all([pay(), pay()])).map((r) => r.status).sort(),
      [201, 409],
    );
    await http
      .post(invoice + '/simulate-payment')
      .set(p.headers)
      .send({ channel: 'card' })
      .expect(409);
    assert.deepEqual(
      (await Promise.all([refund(), refund()])).map((r) => r.status).sort(),
      [201, 409],
    );
    await pay().expect(409);
    await refund().expect(409);
    const final = (await http.get(invoice).set(p.headers).expect(200)).body;
    assert.equal(final.status, 'refunded');
    assert.equal(final.cents, cents);
    assert.equal(final.channel, 'medicare');
    const changes = await db.query(
      "SELECT action FROM audit WHERE target=$1 AND action IN ('payment.simulate','refund.simulate') ORDER BY seq",
      [body.id],
    );
    assert.deepEqual(changes, [{ action: 'payment.simulate' }, { action: 'refund.simulate' }]);
    const entries = await http.get('/audit?limit=100').set(admin.headers).expect(200);
    assert.ok(entries.body.every((e: { clinic: string }) => e.clinic === site));
    assert.ok(!JSON.stringify(entries.body).includes('confidential'));
  }
  assert.equal((await db.query('SELECT * FROM invoices')).length, 3);
  assert.ok(!JSON.stringify(await db.query('SELECT * FROM facts')).includes('confidential'));
});

test('[IAM-001 SCH-001 SCH-003] patient session discovers clinic openings and recovers a committed booking', async (t) => {
  const { http, register, staff, slot } = await clinic(t, 'clinics');
  const north = await staff('doctor');
  const second = await staff('second');
  const slotId = await slot(north);
  await slot(second);
  await slot(await staff('doctor', 'south'));
  const { id: patientId, handle, password } = await register();
  const session = await http
    .post('/auth/session')
    .set('x-clinic', 'north')
    .send({ handle, password })
    .expect(201);
  const headers = {
    Cookie: session.headers['set-cookie'][0].split(';')[0],
    'x-clinic': 'north',
  };
  const directory = await http.get('/practitioners').set(headers).expect(200);
  assert.deepEqual(
    directory.body.map((d: { id: string }) => d.id),
    [north.id, second.id],
  );
  assert.deepEqual(Object.keys(directory.body[0]).sort(), [
    'clinic',
    'handle',
    'id',
    'languages',
    'name',
    'qualification',
    'role',
    'specialty',
  ]);
  const openings = () =>
    http.get('/slots').query({ doctorId: north.id }).set(headers).expect(200);
  assert.deepEqual((await openings()).body, [
    { id: slotId, doctorId: north.id, clinic: 'north', startsAt: '2099-01-01T09:00:00.000Z' },
  ]);
  await http.get('/slots').set(headers).set('x-clinic', 'south').expect(403);
  await http.post('/appointments').set(headers).send({ patientId, slotId }).expect(201);
  assert.deepEqual((await openings()).body, []);
  const scheduled = () => http.get('/appointments?status=scheduled').set(headers).expect(200);
  const [visit] = (await scheduled()).body;
  assert.equal(visit.patientId, patientId);
  assert.equal(visit.slotId, slotId);
  await http
    .post('/appointments/' + visit.id + '/cancel')
    .set(headers)
    .expect(201);
  assert.deepEqual((await scheduled()).body, []);
  assert.equal((await openings()).body[0].id, slotId);
});

test('[IAM-001 SCH-001] sample schedules survive restart and remain clinic-specific', async (t) => {
  const { config, cleanups, db } = await isolatedDatabase(t, 'clinics');
  const options = { ...config, sampleSchedule: true };
  const first = await api(options);
  cleanups.push(() => first.close());
  const http = request(first.getHttpServer());
  const read = async (site: string) => {
    const { body } = await http
      .post('/auth/token')
      .set('x-clinic', site)
      .send({ handle: 'doctor', password: config.passwords.doctor })
      .expect(201);
    const headers = { Authorization: 'Bearer ' + body.token, 'x-clinic': site };
    const doctors = (await http.get('/practitioners').set(headers).expect(200)).body;
    assert.deepEqual(
      doctors.map((d: { name: string }) => d.name),
      ['Dr Mia Chen', 'Dr Arjun Patel', 'Dr Isla Bennett'],
    );
    const schedules = new Set<string>();
    for (const doctor of doctors) {
      assert.equal(doctor.clinic, site);
      assert.ok(doctor.languages.length && doctor.qualification && doctor.specialty);
      const slots = (
        await http.get('/slots').set(headers).query({ doctorId: doctor.id }).expect(200)
      ).body;
      assert.equal(slots.length, 5);
      assert.ok(
        slots.every(
          (s: { clinic: string; doctorId: string }) =>
            s.clinic === site && s.doctorId === doctor.id,
        ),
      );
      schedules.add(slots.map((s: { startsAt: string }) => s.startsAt).join());
    }
    assert.equal(schedules.size, 3);
    return doctors[0].id;
  };
  assert.notEqual(await read('north'), await read('south'));
  await http
    .post('/auth/token')
    .send({ handle: 'third', password: config.passwords.doctor })
    .expect(401);
  const before = await db.query('SELECT id FROM slots ORDER BY id');
  const replica = await api(options);
  cleanups.push(() => replica.close());
  assert.deepEqual(await db.query('SELECT id FROM slots ORDER BY id'), before);
});

test('[SCH-005 IAM-001 SCH-003] only the owning practitioner publishes and withdraws a whole available range', async (t) => {
  const { http, staff, patient, db } = await clinic(t, 'clinics');
  const doctor = await staff('doctor'),
    other = await staff('second'),
    p = await patient();
  const path = '/clinician/availability';
  const range = { startsAt: '2099-01-05T22:00:00Z', endsAt: '2099-01-06T01:00:00Z' };
  const publish = () => http.post(path).set(doctor.headers);
  const week = () => http.get(path + '?from=2099-01-05').set(doctor.headers);
  await http.get(path + '?from=2099-01-05').expect(401);
  for (const user of [p, await staff('desk'), await staff('admin')]) {
    await http
      .get(path + '?from=2099-01-05')
      .set(user.headers)
      .expect(403);
    await http.post(path).set(user.headers).send(range).expect(403);
  }
  await publish().set('x-clinic', 'south').send(range).expect(403);
  await publish()
    .send({ ...range, doctorId: other.id })
    .expect(400);
  await publish()
    .send({ ...range, endsAt: range.startsAt })
    .expect(400);
  await publish()
    .send({ ...range, startsAt: '2099-01-05T22:15:00Z' })
    .expect(400);
  await publish()
    .send({ ...range, endsAt: '2099-01-06T14:00:00Z' })
    .expect(400);
  await publish()
    .send({ startsAt: '2020-01-01T01:00:00Z', endsAt: '2020-01-01T02:00:00Z' })
    .expect(422);
  await publish().send(range).expect(201, { count: 6 });
  await publish()
    .send({ ...range, startsAt: '2099-01-05T21:00:00Z' })
    .expect(409);
  const slots = (await week().expect(200)).body;
  assert.equal(slots.length, 6);
  assert.deepEqual((await http.get(path + '?from=2099-01-05').set(other.headers)).body, []);
  const id = slots[0].id;
  const withdraw = () => http.delete(path + '/' + id);
  await withdraw().set(other.headers).expect(404);
  await withdraw().set(p.headers).expect(403);
  await withdraw()
    .set((await staff('doctor', 'south')).headers)
    .expect(404);
  const book = () =>
    http.post('/appointments').set(p.headers).send({ patientId: p.id, slotId: id });
  const appt = (await book().expect(201)).body;
  await withdraw().set(doctor.headers).expect(409);
  const booked = (await week()).body[0];
  assert.deepEqual(booked, { id, startsAt: '2099-01-05T22:00:00.000Z', patientName: 'Test' });
  await http
    .post('/appointments/' + appt.id + '/cancel')
    .set(p.headers)
    .expect(201);
  await withdraw().set(doctor.headers).expect(204);
  await book().expect(409);
  assert.equal((await http.get('/slots').set(p.headers)).body.length, 5);
  assert.equal((await week()).body.length, 5);
  await publish()
    .send({ ...range, endsAt: '2099-01-05T22:30:00Z' })
    .expect(201, { count: 1 });
  assert.equal((await week()).body.length, 6);
  assert.equal(
    (await db.query("SELECT * FROM appointments WHERE status='cancelled'")).length,
    1,
  );
  assert.equal((await db.query("SELECT * FROM audit WHERE action='slot.published'")).length, 7);
});

test('[SCH-005 SCH-001] competing API replicas cannot book and withdraw the same opening', async (t) => {
  const { config, cleanups, staff, patient, http, slot, db } = await clinic(t, 'clinics');
  const replica = await api(config);
  cleanups.push(() => replica.close());
  const d = await staff('doctor'),
    p = await patient();
  const slotId = await slot(d);
  const responses = await Promise.all([
    http.post('/appointments').set(p.headers).send({ slotId, patientId: p.id }),
    request(replica.getHttpServer())
      .delete('/clinician/availability/' + slotId)
      .set(d.headers),
  ]);
  const [a, b] = responses.map((r) => r.status);
  assert.ok((a === 201 && b === 409) || (a === 409 && b === 204), [a, b].join(','));
  const [row] = await db.query('SELECT published FROM slots WHERE id=$1', [slotId]);
  assert.equal(row.published, a === 201);
  assert.equal((await db.query('SELECT * FROM facts')).length, a === 201 ? 1 : 0);
});

test('[SCH-005 EVT-002] moving to a withdrawn time preserves the original visit and outbox', async (t) => {
  const { http, staff, patient, slot, db } = await clinic(t, 'clinics');
  const doctor = await staff('doctor'),
    p = await patient();
  const original = await slot(doctor),
    target = await slot(doctor, '2099-01-01T09:30:00Z');
  const visit = await http
    .post('/appointments')
    .set(p.headers)
    .send({ slotId: original, patientId: p.id })
    .expect(201);
  await http
    .delete('/clinician/availability/' + target)
    .set(doctor.headers)
    .expect(204);
  await http
    .post('/appointments/' + visit.body.id + '/reschedule')
    .set(p.headers)
    .send({ slotId: target })
    .expect(409);
  assert.deepEqual(await db.query('SELECT "slotId", version FROM appointments'), [
    { slotId: original, version: 1 },
  ]);
  for (const table of ['facts', 'outbox']) {
    assert.equal((await db.query('SELECT * FROM ' + table)).length, 1);
  }
});

test('[BIL-004 BIL-001 IAM-002] sandbox checkout binds one owned invoice to one verified AUD settlement', async (t) => {
  const { config, db, http, patient, staff, slot, cleanups } = await clinic(t, 'care');
  const owner = await patient();
  const other = await patient();
  const south = await patient('south');
  const doctor = await staff('doctor');
  const admin = await staff('admin');
  const { body } = await http
    .post('/appointments')
    .set(owner.headers)
    .send({ patientId: owner.id, slotId: await slot(doctor) })
    .expect(201);
  // Completion and pricing are exercised by BIL-003. Start here at the billing boundary.
  await db.query(
    "INSERT INTO invoices (appointment_id,clinic,cents) VALUES ($1,'north',8000)",
    [body.id],
  );
  const invoice = '/invoices/' + body.id;
  const path = invoice + '/checkout';
  await http.post(path).set(owner.headers).expect(404);
  await http.post('/webhooks/stripe').expect(404);
  const signingSecret = 'whsec_fixture';
  const app = await api({
    ...config,
    stripe: {
      key: 'sk_test_fixture',
      origin: 'http://localhost:5173',
      signingSecret,
      polling: false,
    },
  });
  cleanups.push(() => app.close());
  const client = request(app.getHttpServer());
  const checkout = () => client.post(path).set(owner.headers);
  const attempts: string[] = [];
  let paid = false;
  const session = {
    id: 'cs_test_fixture',
    livemode: false,
    object: 'checkout.session',
    mode: 'payment',
    currency: 'aud',
    amount_total: 8000,
    status: 'open',
    payment_status: 'unpaid',
    client_reference_id: '',
    url: 'https://checkout.stripe.com/c/pay/fixture',
  };
  const complete = () => ({
    ...session,
    status: 'complete',
    payment_status: 'paid',
    payment_intent: 'pi_fixture',
    url: null,
  });
  t.mock.method(
    app.get(SandboxGateway),
    'checkout',
    async ({ attempt, cents }: { attempt: string; cents: number }) => {
      assert.equal(cents, 8000);
      attempts.push(attempt);
      session.client_reference_id = attempt;
      return paid ? complete() : { ...session };
    },
  );
  await client.post(path).expect(401);
  await client.post(path).set(doctor.headers).expect(403);
  for (const p of [other, south]) await client.post(path).set(p.headers).expect(404);
  assert.equal(attempts.length, 0);
  await Promise.all([
    checkout().expect(200, { status: 'open', url: session.url }),
    checkout().expect(200),
  ]);
  assert.equal(new Set(attempts).size, 1);
  const card = { channel: 'card' };
  await http
    .post(invoice + '/simulate-payment')
    .set(owner.headers)
    .send(card)
    .expect(409);
  await http
    .post(invoice + '/pay')
    .set(admin.headers)
    .send(card)
    .expect(409);
  const notify = (
    changes: Record<string, unknown> = {},
    secret = signingSecret,
    expired = false,
  ) => {
    const data = JSON.stringify({
      id: 'evt_test',
      object: 'event',
      livemode: false,
      type: expired ? 'checkout.session.expired' : 'checkout.session.completed',
      data: { object: { ...complete(), ...changes } },
    });
    const time = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', secret)
      .update(time + '.' + data)
      .digest('hex');
    return client
      .post('/webhooks/stripe')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', 't=' + time + ',v1=' + signature)
      .send(data);
  };
  await notify({}, 'wrong').expect(400);
  for (const changes of [
    { amount_total: 1 },
    { currency: 'usd' },
    { livemode: true },
    { payment_status: 'unpaid' },
    { id: 'cs_test_wrong' },
    { client_reference_id: 'another' },
  ])
    await notify(changes).expect(400);
  const expire = () =>
    notify(
      { status: 'expired', payment_status: 'unpaid', payment_intent: null },
      signingSecret,
      true,
    );
  await expire().expect(204);
  await expire().expect(204);
  session.id = 'cs_test_second';
  await checkout().expect(200);
  assert.notEqual(attempts[0], attempts.at(-1));
  await db.query(
    "ALTER TABLE audit ADD CONSTRAINT reject_stripe CHECK (action <> 'payment.stripe_sandbox')",
  );
  await notify().expect(500);
  assert.equal((await client.get('/invoices').set(owner.headers)).body[0].status, 'pending');
  await db.query('ALTER TABLE audit DROP CONSTRAINT reject_stripe');
  paid = true;
  await checkout().expect(200, { status: 'paid' });
  await Promise.all([notify().expect(204), notify().expect(204)]);
  await http
    .post(invoice + '/refund')
    .set(admin.headers)
    .expect(409);
  await checkout().expect(409);
  const result = (await client.get(invoice).set(owner.headers).expect(200)).body;
  assert.equal(result.status, 'paid');
  assert.equal(result.stripe_session, undefined);
  assert.deepEqual(
    await db.query("SELECT actor_id FROM audit WHERE action='payment.stripe_sandbox'"),
    [{ actor_id: owner.id }],
  );
});

test('[BIL-006 BIL-005 BIL-004 BIL-003] private Stripe billing excludes simulation and reconciles across replicas', async (t) => {
  const { config, db, http, patient, staff, slot, cleanups } = await clinic(t, 'care');
  const owner = await patient();
  const doctor = await staff('doctor');
  const sandbox = {
    ...config,
    stripe: {
      key: 'rk_test_fixture',
      origin: 'http://localhost:5173',
      signingSecret: '',
      polling: true,
    },
  };
  const apps = await Promise.all([api(sandbox), api(sandbox)]);
  const client = request(apps[0].getHttpServer());
  let reads = 0;
  let fail = true;
  for (const app of apps) {
    cleanups.push(() => app.close());
    const service = app.get(CheckoutService);
    await service.onModuleDestroy(); // Drive the timer manually in this race.
    t.mock.method(
      app.get(SandboxGateway),
      'checkout',
      async ({
        attempt,
        session,
        cents,
      }: {
        attempt: string;
        session: string | null;
        cents: number;
      }) => {
        const state = {
          object: 'checkout.session',
          id: 'cs_test_' + attempt,
          client_reference_id: attempt,
          mode: 'payment',
          currency: 'aud',
          amount_total: cents,
          livemode: false,
        };
        if (!session)
          return { ...state, status: 'open', url: 'https://checkout.stripe.com/c/pay/fixture' };
        reads++;
        assert.equal(session, state.id);
        if (fail && reads === 1) throw Error('provider timeout');
        return {
          ...state,
          status: 'complete',
          payment_status: 'paid',
          payment_intent: 'pi_' + attempt,
        };
      },
    );
  }
  const list = async () => (await client.get('/invoices').set(owner.headers).expect(200)).body;
  await client.post('/webhooks/stripe').expect(404);
  const paths: string[] = [];
  for (const time of ['09:00', '09:30', '10:00']) {
    const { body } = await http
      .post('/appointments')
      .set(owner.headers)
      .send({ patientId: owner.id, slotId: await slot(doctor, '2099-01-01T' + time + ':00Z') })
      .expect(201);
    await db.query(
      "INSERT INTO invoices (appointment_id,clinic,cents) VALUES ($1,'north',8000)",
      [body.id],
    );
    paths.push('/invoices/' + body.id);
  }
  assert.equal((await list())[0].canSimulate, undefined);
  assert.equal((await list())[0].checkout, 'stripe-sandbox');
  const simulate = (path: string) =>
    client
      .post(path + '/simulate-payment')
      .set(owner.headers)
      .send({ channel: 'card' });
  const checkout = (path: string) => client.post(path + '/payment').set(owner.headers);
  await simulate(paths[0]).expect(409);
  const admin = await staff('admin');
  await client
    .post(paths[0] + '/pay')
    .set(admin.headers)
    .send({ channel: 'card' })
    .expect(409);
  await checkout(paths[0]).send({ provider: 'simulated' }).expect(400);
  // A previously simulated invoice keeps its history when the provider changes.
  await http
    .post(paths[0] + '/payment')
    .set(owner.headers)
    .expect(200, { status: 'paid' });
  assert.equal((await list())[2].checkout, undefined);
  await checkout(paths[0]).expect(409);
  for (const path of paths.slice(1)) {
    const session = await checkout(path).expect(200);
    assert.equal(session.body.status, 'open');
    await simulate(path).expect(409);
  }
  assert.equal((await list())[0].canSimulate, undefined);
  const scan = () => Promise.all(apps.map((app) => app.get(CheckoutService).reconcileDue()));
  await scan();
  assert.equal(reads, 2);
  assert.equal((await list())[0].status, 'pending');
  await scan();
  assert.equal(reads, 2);
  fail = false;
  await db.query("UPDATE invoices SET stripe_check_after=now() WHERE status='pending'");
  await scan();
  await scan();
  assert.equal(reads, 3);
  assert.deepEqual(
    (await list()).map((r: { status: string }) => r.status),
    ['paid', 'paid', 'paid'],
  );
  assert.equal(
    (await db.query("SELECT * FROM audit WHERE action='payment.stripe_sandbox'")).length,
    2,
  );
});

test('[CAT-001 IAM-001] service catalogue is organization scoped and separate from availability', async (t) => {
  const { db, http, patient, staff } = await clinic(t, 'care');
  const path = '/care-catalogue';
  const north = await patient();
  const south = await staff('doctor', 'south');
  const read = async (actor: typeof north) =>
    (await http.get(path).set(actor.headers).expect(200)).body;

  await http.get(path).expect(401);
  await http.get(path).set(north.headers).set('x-clinic', 'south').expect(403);
  await http
    .get(path)
    .set((await staff('admin')).headers)
    .expect(403);
  const catalog = await read(north);
  assert.deepEqual(catalog.organization, {
    id: 'north',
    name: 'North clinic',
    defaultTimeZone: 'Australia/Sydney',
  });
  assert.equal(catalog.services.length, 1);
  const [service] = catalog.services;
  assert.equal(service.id, 'general-consultation');
  assert.equal(service.name, 'General consultation');
  assert.equal(service.durationMinutes, 30);
  assert.deepEqual(
    service.options.slice(0, 2).map((o: { mode: string }) => o.mode),
    ['video', 'phone'],
  );
  assert.equal(service.feeCents, 8000);
  assert.equal(service.options.length, 4);
  const [, , harbour, garden] = service.options;
  assert.equal(harbour.mode, 'in_person');
  assert.equal(harbour.location.id, 'harbour');
  assert.ok(harbour.location.address);
  assert.equal(harbour.location.timeZone, 'Australia/Sydney');
  assert.equal(garden.location.id, 'park');
  assert.deepEqual(await read(await staff('doctor')), catalog);
  const other = await read(south);
  assert.equal(other.organization.id, 'south');
  assert.equal(other.services[0].options.length, 3);
  assert.equal(other.services[0].options[2].location.id, 'river');
  assert.deepEqual((await http.get('/slots').set(north.headers).expect(200)).body, []);

  // A local site ID can also exist in a different organization.
  await db.query(
    "INSERT INTO locations VALUES ('south','harbour','Other site','Example St','Australia/Sydney',true)",
  );
  assert.deepEqual(await read(north), catalog);
  await db.query("UPDATE locations SET active=false WHERE clinic='north' AND id='harbour'");
  assert.deepEqual((await read(north)).services[0].options, [
    ...service.options.slice(0, 2),
    garden,
  ]);
  await db.query("UPDATE healthcare_services SET active=false WHERE clinic='north'");
  assert.deepEqual((await read(north)).services, []);
  assert.deepEqual(await read(south), other);
  await db.query("DELETE FROM service_options WHERE clinic='south' AND location_id IS NULL");
  await db.query("UPDATE locations SET active=false WHERE clinic='south'");
  assert.deepEqual((await read(south)).services, []);
  await db.query(
    "DELETE FROM service_options WHERE clinic='south'; DELETE FROM healthcare_services WHERE clinic='south'",
  );
  await db.query("DELETE FROM locations WHERE clinic='south'");
  await db.query("DELETE FROM organizations WHERE clinic='south'");
  await http.get(path).set(south.headers).expect(503);
});

test('[CAT-002] a service option has one same-organization site exactly for in-person care', async (t) => {
  const { db } = await isolatedDatabase(t, 'care');
  const add = (mode: string, location: string | null) =>
    db.query(
      "INSERT INTO service_options(clinic,service_id,mode,location_id) VALUES ('north','general-consultation',$1,$2)",
      [mode, location],
    );
  await assert.rejects(add('in_person', 'river'), { code: '23503' });
  await assert.rejects(add('in_person', null), { code: '23514' });
  await assert.rejects(add('video', 'harbour'), { code: '23514' });
  await assert.rejects(add('phone', 'park'), { code: '23514' });
  await assert.rejects(add('unknown', null), { code: '23514' });
  await assert.rejects(add('phone', null), { code: '23505' });
  await assert.rejects(add('in_person', 'park'), { code: '23505' });
  await assert.rejects(db.query('UPDATE healthcare_services SET duration_minutes=15'), {
    code: '23514',
  });
  assert.deepEqual(await db.runMigrations(), []);
});

test('[EVT-001] catalogue migration preserves existing appointments without inventing a mode', async (t) => {
  const { db, http, patient, staff, slot } = await clinic(t, 'care');
  // Exercise this migration on an occupied slot without rewinding unrelated migrations.
  const migration = db.migrations.find(
    (m) => m.constructor.name === 'HybridCatalogue1780000000010',
  );
  assert.ok(migration);
  const runner = db.createQueryRunner();
  try {
    const hybrid = db.migrations.find(
      (m) => m.constructor.name === 'HybridBooking1780000000011',
    );
    assert.ok(hybrid);
    const discovery = db.migrations.find(
      (m) => m.constructor.name === 'PracticeDiscovery1780000000012',
    );
    assert.ok(discovery);
    const owner = await patient();
    const slotId = await slot(await staff('doctor'));
    const booked = await http
      .post('/appointments')
      .set(owner.headers)
      .send({ patientId: owner.id, slotId })
      .expect(201);
    const history = async () =>
      (
        await http
          .get('/appointments/' + booked.body.id)
          .set(owner.headers)
          .expect(200)
      ).body;
    const before = await history();
    const followUps = db.migrations.find(
      (m) => m.constructor.name === 'FollowUps1780000000029',
    );
    assert.ok(followUps);
    const waitlist = db.migrations.find(
      (m) => m.constructor.name === 'CancellationList1780000000033',
    );
    assert.ok(waitlist);
    await waitlist.down(runner);
    await followUps.down(runner);
    await discovery.down(runner);
    await hybrid.down(runner);
    await migration.down(runner);
    await migration.up(runner);
    await hybrid.up(runner);
    await discovery.up(runner);
    await followUps.up(runner);
    await waitlist.up(runner);
    assert.deepEqual(await history(), before);
    assert.deepEqual(await reconcile(db), {
      appointments: 1,
      events: 1,
      pending: 1,
      issues: [],
    });
    await http.get('/care-catalogue').set(owner.headers).expect(200);
  } finally {
    await runner.release();
  }
});

test('[SCH-001 SCH-007 EVT-001 BIL-001] hybrid slots share capacity and retain agreed terms through completion', async (t) => {
  const { http, db, patient, staff, config, cleanups } = await clinic(t, 'care');
  const replica = await api(config);
  cleanups.push(() => replica.close());
  const peer = request(replica.getHttpServer());
  const owner = await patient(),
    other = await patient(),
    doctor = await staff('doctor');
  const options = async (actor: typeof owner) =>
    (await http.get('/care-catalogue').set(actor.headers).expect(200)).body.services[0].options;
  const [video, phone, site, park] = await options(owner);
  const [foreign] = await options(await patient('south'));
  const publish = (
    optionIds: string[],
    startsAt = '2099-01-01T09:00:00Z',
    endsAt = '2099-01-01T10:00:00Z',
  ) =>
    http
      .post('/clinician/availability')
      .set(doctor.headers)
      .send({ startsAt, endsAt, optionIds });
  await publish([]).expect(400);
  await publish([video.id, video.id]).expect(400);
  await publish([video.id, foreign.id]).expect(409);
  await publish([site.id, park.id]).expect(409);
  await publish([video.id, site.id]).expect(201);
  await publish([park.id], '2099-01-01T10:00:00Z', '2099-01-01T10:30:00Z').expect(201);
  const slots = async (optionId: string) =>
    (await http.get('/slots').set(owner.headers).query({ optionId }).expect(200)).body;
  const [first, later] = await slots(video.id);
  const [wrong] = await slots(park.id);
  assert.deepEqual(await slots(site.id), [first, later]);
  assert.deepEqual(await slots(phone.id), []);
  assert.deepEqual(await slots(foreign.id), []);
  const book = (
    client: typeof http,
    actor: typeof owner,
    option: { id: string; quote: string },
  ) =>
    client.post('/appointments').set(actor.headers).send({
      patientId: actor.id,
      slotId: first.id,
      optionId: option.id,
      quote: option.quote,
    });
  await book(http, owner, phone).expect(409);
  await http
    .post('/appointments')
    .set(owner.headers)
    .send({ patientId: owner.id, slotId: first.id })
    .expect(409);
  await db.query("UPDATE healthcare_services SET fee_cents=7200 WHERE clinic='north'");
  await book(http, owner, site).expect(409);
  const [newVideo, , newSite] = await options(owner);
  const results = await Promise.all([book(peer, other, newVideo), book(http, owner, newSite)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const winner = results[0].status === 201 ? other : owner;
  const booked = results.find((r) => r.status === 201)!.body;
  assert.equal(booked.terms.cents, 7200);
  assert.equal(booked.terms.mode, winner === owner ? 'in_person' : 'video');
  if (winner === owner) assert.equal(booked.terms.location.id, 'harbour');
  else assert.equal(booked.terms.location, undefined);
  assert.deepEqual(await slots(site.id), [later]);
  const path = '/appointments/' + booked.id;
  const move = (slotId: string) =>
    http
      .post(path + '/reschedule')
      .set(winner.headers)
      .send({ slotId, expectedVersion: 1 });
  await move(wrong.id).expect(409);
  await db.query("UPDATE healthcare_services SET fee_cents=9300 WHERE clinic='north'");
  const moved = await move(later.id).expect(201);
  assert.deepEqual(moved.body.terms, booked.terms);
  await db.query("UPDATE healthcare_services SET active=false WHERE clinic='north'");
  assert.deepEqual(await slots(site.id), []);
  const history = (await http.get(path).set(winner.headers).expect(200)).body;
  assert.equal(history.events[0].schemaVersion, 2);
  assert.deepEqual(history.state.terms, booked.terms);
  const arrival = await http
    .post(path + '/check-in')
    .set(winner.headers)
    .send({ expectedVersion: 2 })
    .expect(201);
  await http
    .post(path + '/call')
    .set(doctor.headers)
    .send(arrival.body)
    .expect(201);
  await http
    .post(path + '/start')
    .set(doctor.headers)
    .expect(201);
  await http
    .post(path + '/notes')
    .set(doctor.headers)
    .send({ notes: 'Synthetic visit' })
    .expect(201);
  await http
    .post(path + '/complete')
    .set(doctor.headers)
    .expect(201);
  assert.deepEqual(await db.query('SELECT cents FROM invoices'), [{ cents: 7200 }]);
  assert.deepEqual((await reconcile(db)).issues, []);
});

test('[SCH-007 CAT-001 EVT-001] a physical visit cannot silently switch to another address or a republished option', async (t) => {
  const { http, db, patient, staff } = await clinic(t, 'care');
  const person = await patient(),
    doctor = await staff('doctor');
  const [, phone, site, park] = (
    await http.get('/care-catalogue').set(person.headers).expect(200)
  ).body.services[0].options;
  const publish = (start: string, optionIds: string[]) =>
    http
      .post('/clinician/availability')
      .set(doctor.headers)
      .send({ startsAt: start, endsAt: '2099-01-01T10:00:00Z', optionIds })
      .expect(201);
  await publish('2099-01-01T09:00:00Z', [site.id, phone.id]);
  const [first, later] = (
    await http.get('/slots').set(person.headers).query({ optionId: site.id }).expect(200)
  ).body;
  const book = (slotId: string) =>
    http
      .post('/appointments')
      .set(person.headers)
      .send({ patientId: person.id, slotId, optionId: site.id, quote: site.quote });
  const booked = (await book(first.id).expect(201)).body;
  const path = '/appointments/' + booked.id;
  assert.deepEqual(booked.terms.location, site.location);
  const move = () =>
    http
      .post(path + '/reschedule')
      .set(person.headers)
      .send({ slotId: later.id, expectedVersion: 1 });
  await db.query(
    "UPDATE locations SET address='Changed address' WHERE clinic='north' AND id='harbour'",
  );
  await move().expect(409);
  await book(later.id).expect(409);
  await db.query("UPDATE locations SET address=$1 WHERE clinic='north' AND id='harbour'", [
    site.location.address,
  ]);
  await http
    .delete('/clinician/availability/' + later.id)
    .set(doctor.headers)
    .expect(204);
  await publish('2099-01-01T09:30:00Z', [park.id]);
  await move().expect(409);
  await book(later.id).expect(409);
  assert.deepEqual((await http.get(path).set(person.headers).expect(200)).body.state, booked);
  assert.deepEqual(await reconcile(db), { appointments: 1, events: 1, pending: 1, issues: [] });
});

test('[CAT-003 CAT-001] practice discovery respects actor, doctor, capacity and completed history', async (t) => {
  const { http, db, patient, staff } = await clinic(t, 'care');
  const person = await patient(),
    other = await patient(),
    doctor = await staff('doctor'),
    second = await staff('second');
  const serviceId = 'general-consultation';
  const list = (actor: typeof person, doctorId?: string) =>
    http.get('/practices').set(actor.headers).query({ serviceId, doctorId });
  await http.get('/practices').query({ serviceId }).expect(401);
  await list(doctor).expect(403);
  await list(person).set('x-clinic', 'south').expect(403);
  await list(person, 'not-a-uuid').expect(400);
  await list(person).query({ latitude: '-33.8' }).expect(400);
  const [, , site, park] = (await http.get('/care-catalogue').set(person.headers)).body
    .services[0].options;
  const empty = (await list(person).expect(200)).body;
  assert.deepEqual(
    empty.map((r: { optionId: string }) => r.optionId),
    [site.id, park.id],
  );
  assert.equal(empty[1].locality, 'Chatswood NSW 2067');
  assert.equal(empty[0].nextAt, null);
  const startsAt = '2099-01-01T09:00:00Z',
    endsAt = '2099-01-01T10:00:00Z';
  for (const [member, option] of [
    [doctor, site],
    [second, park],
  ] as const)
    await http
      .post('/clinician/availability')
      .set(member.headers)
      .send({ startsAt, endsAt, optionIds: [option.id] })
      .expect(201);
  const [first, later] = (
    await http.get('/slots').set(person.headers).query({ optionId: site.id })
  ).body;
  assert.equal((await list(person, second.id)).body[0].nextAt, null);
  assert.equal((await list(person, second.id)).body[1].nextAt, first.startsAt);
  const booked = await http
    .post('/appointments')
    .set(person.headers)
    .send({ patientId: person.id, slotId: first.id, optionId: site.id, quote: site.quote })
    .expect(201);
  assert.equal((await list(person)).body[1].nextAt, later.startsAt);
  assert.equal((await list(other)).body[1].nextAt, first.startsAt);
  assert.equal((await list(other)).body[0].nextAt, later.startsAt);
  assert.equal((await list(person)).body[0].lastVisit, null);
  const path = '/appointments/' + booked.body.id;
  const arrival = await http
    .post(path + '/check-in')
    .set(person.headers)
    .send({ expectedVersion: 1 })
    .expect(201);
  await http
    .post(path + '/call')
    .set(doctor.headers)
    .send(arrival.body)
    .expect(201);
  await http
    .post(path + '/start')
    .set(doctor.headers)
    .expect(201);
  await http
    .post(path + '/notes')
    .set(doctor.headers)
    .send({ notes: 'Synthetic visit' })
    .expect(201);
  await http
    .post(path + '/complete')
    .set(doctor.headers)
    .expect(201);
  assert.equal((await list(person)).body[0].lastVisit, first.startsAt);
  assert.equal((await list(other)).body[0].lastVisit, null);
  await db.query("UPDATE locations SET active=false WHERE clinic='north' AND id='harbour'");
  assert.equal((await list(person)).body.length, 1);
  await db.query("UPDATE healthcare_services SET active=false WHERE clinic='north'");
  assert.deepEqual((await list(person)).body, []);
});
