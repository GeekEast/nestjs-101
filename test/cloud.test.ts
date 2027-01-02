import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { consumeActivity, publishNext } from '@careflow/api';
import { clinic } from './clinic';
import { api } from './support';

test('[WRM-001 EVT-002] cloud matching consumes a ticket only if the booking commits', async (t) => {
  const { db, http, staff, slot, patient } = await clinic(t, 'cloud');
  const p = await patient();
  const doctor = await staff('doctor');
  const join = async () =>
    (await http.post('/waiting-room/join').set(p.headers).expect(201)).body.ticketId;
  const ticket = await join();
  const match = (slotId: string) =>
    http.post('/waiting-room/match').set(doctor.headers).send({ slotId });
  const taken = await slot(doctor);
  await http
    .post('/appointments')
    .set(p.headers)
    .send({ slotId: taken, patientId: p.id })
    .expect(201);
  await match(taken).expect(409);
  assert.equal(await join(), ticket);
  const free = await slot(doctor, '2099-01-01T10:00:00Z');
  const other = await staff('second');
  const otherSlot = await slot(other, '2099-01-01T11:00:00Z');
  const results = await Promise.all([
    match(free),
    http.post('/waiting-room/match').set(other.headers).send({ slotId: otherSlot }),
  ]);
  assert.ok(results.every((r) => [201, 404, 409].includes(r.status)));
  assert.equal(results.filter((r) => r.status === 201 && r.body.id === ticket).length, 1);
  assert.equal((await db.query('SELECT * FROM waiting_tickets')).length, 0);
  assert.equal((await db.query('SELECT * FROM facts')).length, 2);
  assert.equal((await db.query('SELECT * FROM outbox')).length, 2);
});

test('[IAM-003] a portal can only issue, use and revoke its own role sessions', async (t) => {
  const { http, config, register, staff, db } = await clinic(t, 'cloud');
  const { handle, password } = await register();
  const patient: { handle: string; password: string } = { handle, password };
  const clinician = { handle: 'doctor', password: config.passwords.doctor };
  const header = 'x-careflow-portal';
  const path = '/auth/session';
  const login = (portal: string, input: typeof patient) =>
    http.post(path).set(header, portal).send(input);
  await login('patient', clinician).expect(403);
  await login('clinician', patient).expect(403);
  await login('clinician', { handle: 'admin', password: config.passwords.admin }).expect(403);
  await login('unknown', patient).expect(400);
  await http.post('/auth/token').set(header, 'clinician').send(patient).expect(403);
  await http.post('/auth/token').set(header, 'patient').send(patient).expect(201);
  assert.equal((await db.query('SELECT 1 FROM sessions')).length, 0);
  const enter = async (portal: string, input: typeof patient) => {
    const response = await login(portal, input).expect(201);
    const raw = response.headers['set-cookie'][0];
    assert.ok(raw.startsWith('__Host-careflow-' + portal + '='));
    assert.match(raw, /^__Host-careflow-\w+=.*; Path=\/; .*HttpOnly; Secure; SameSite=Strict/);
    assert.doesNotMatch(raw, /Domain=/i);
    return { [header]: portal, Cookie: raw.split(';')[0] as string };
  };
  const p = await enter('patient', patient);
  const c = await enter('clinician', clinician);
  for (const [own, other] of [
    [p, c],
    [c, p],
  ]) {
    await http
      .get(path)
      .set({ ...own, Cookie: other.Cookie })
      .expect(401);
    const wrong = {
      ...own,
      Cookie: own.Cookie.split('=')[0] + '=' + other.Cookie.split('=')[1],
    };
    await http.get(path).set(wrong).expect(403);
    await http.get('/practitioners').set(wrong).expect(403);
    await http.delete(path).set(wrong).expect(204);
    await http.get(path).set(other).expect(200);
  }
  await http
    .get('/practitioners')
    .set((await staff('doctor')).headers)
    .set(header, 'patient')
    .expect(403);
  await http.get(path).set(p).set('x-clinic', 'south').expect(403);
  await http.delete(path).set(p).expect(204);
  await http.get(path).set(p).expect(401);
  await http.get(path).set(c).expect(200);
  await http.delete(path).set(c).expect(204);
  await http.get(path).set(c).expect(401);
});

test('[IAM-001] cloud replicas share expiry, clinic checks and logout without sticky routing', async (t) => {
  const { http, config, cleanups, db } = await clinic(t, 'cloud');
  const peer = await api(config);
  cleanups.push(() => peer.close());
  const other = request(peer.getHttpServer());
  const login = async () => {
    const response = await http
      .post('/auth/session')
      .send({ handle: 'desk', password: config.passwords.desk })
      .expect(201);
    const header = response.headers['set-cookie'][0];
    assert.match(header, /Secure/);
    return header.split(';')[0];
  };
  const cookie = await login();
  await other.get('/practitioners').set('Cookie', cookie).expect(200);
  await other.get('/practitioners').set('Cookie', cookie).set('x-clinic', 'south').expect(403);
  await other.delete('/auth/session').set('Cookie', cookie).expect(204);
  await http.get('/practitioners').set('Cookie', cookie).expect(401);
  const expiring = await login();
  await db.query('UPDATE sessions SET expires_at=now()');
  await other.get('/practitioners').set('Cookie', expiring).expect(401);
  await other.get('/health/ready').expect(200);
  await db.query('ALTER TABLE activity_inbox RENAME TO unavailable');
  await other.get('/health/ready').expect(503);
  await other.get('/health/live').expect(200);
});

test('[EVT-002 EVT-003 EVT-004] relay lease recovery fences stale senders and a lost delete leaves one activity', async (t) => {
  const { db, http, staff, slot, patient } = await clinic(t, 'cloud');
  const p = await patient();
  const slotId = await slot(await staff('doctor'));
  await http.post('/appointments').set(p.headers).send({ patientId: p.id, slotId }).expect(201);
  const read = async (headers: Record<string, string>) =>
    (await http.get('/me/timeline').set(headers).expect(200)).body;
  assert.deepEqual(await read(p.headers), []);
  const sent: string[] = [];
  const stale = await publishNext(db, async (id) => {
    sent.push(id);
    assert.equal(await publishNext(db, async () => assert.fail()), false);
    await db.query('UPDATE outbox SET leased_until=now()');
    await assert.rejects(
      publishNext(db, async () => {
        throw new Error('send failed');
      }),
      /send failed/,
    );
  });
  assert.equal(stale, false);
  assert.equal((await db.query('SELECT sent_at FROM outbox'))[0].sent_at, null);
  await db.query('UPDATE outbox SET leased_until=now()');
  assert.ok(
    await publishNext(db, async (id) => {
      sent.push(id);
    }),
  );
  assert.equal(sent[0], sent[1]);
  await assert.rejects(
    consumeActivity(db, sent[0], async () => {
      throw new Error('lost delete');
    }),
    /lost delete/,
  );
  assert.equal((await read(p.headers)).length, 1);
  let acks = 0;
  const ack = async () => {
    acks++;
  };
  await Promise.all(sent.map((id) => consumeActivity(db, id, ack)));
  for (const bad of ['bad', randomUUID()])
    assert.equal(await consumeActivity(db, bad, ack), false);
  assert.equal(acks, 2);
  assert.equal((await read(p.headers)).length, 1);
  assert.deepEqual(await read((await patient()).headers), []);
  assert.deepEqual(await read((await patient('south')).headers), []);
});

test('[IAM-001] patients restore a minimal cookie session on a peer and lose it on logout or expiry', async (t) => {
  const { http, config, cleanups, db } = await clinic(t, 'cloud');
  const peer = await api(config);
  cleanups.push(() => peer.close());
  const other = request(peer.getHttpServer());
  const credentials = { handle: 'p_river', password: randomUUID() };
  const registration = { ...credentials, name: 'River Demo', history: 'Synthetic history' };
  const south = { 'x-clinic': 'south' };
  const registered = await http.post('/patients').set(south).send(registration).expect(201);
  const member = {
    id: registered.body.id,
    clinic: 'south',
    role: 'patient',
    handle: credentials.handle,
    name: registration.name,
  };
  assert.deepEqual(registered.body, member);
  await http.post('/patients').set(south).send(registration).expect(409);
  await http.post('/auth/session').send(credentials).expect(401);
  await http.get('/auth/session').set(south).expect(401);
  const token = await http.post('/auth/token').set(south).send(credentials).expect(201);
  await other
    .get('/auth/session')
    .set(south)
    .set('Authorization', 'Bearer ' + token.body.token)
    .expect(401);
  const login = async () => {
    const result = await http.post('/auth/session').set(south).send(credentials).expect(201);
    assert.deepEqual(result.body, {
      id: member.id,
      clinic: 'south',
      role: 'patient',
      claims: ['schedule'],
    });
    const cookie = result.headers['set-cookie'][0];
    for (const attribute of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Max-Age=900'])
      assert.ok(cookie.includes(attribute));
    return cookie.split(';')[0];
  };
  const cookie = await login();
  await other.get('/auth/session').set('Cookie', cookie).expect(403);
  const session = await other
    .get('/auth/session')
    .set(south)
    .set('Cookie', cookie)
    .expect(200)
    .expect('Cache-Control', 'no-store');
  const { expiresAt, ...view } = session.body;
  assert.deepEqual(view, { ...member, waitlist: true });
  assert.ok(Date.parse(expiresAt) > Date.now());
  const restored = await http.get('/auth/session').set(south).set('Cookie', cookie).expect(200);
  assert.equal(restored.body.expiresAt, expiresAt);
  await other.delete('/auth/session').set(south).set('Cookie', cookie).expect(204);
  await http.get('/auth/session').set(south).set('Cookie', cookie).expect(401);
  const expiring = await login();
  await db.query('UPDATE sessions SET expires_at=now()');
  await other.get('/auth/session').set(south).set('Cookie', expiring).expect(401);
});

test('[IAM-003 SUP-001] Support requires its own role session, clinic, and purpose', async (t) => {
  const { http, config, staff, register } = await clinic(t, 'cloud');
  const p = await register(),
    foreign = await register('south');
  const portal = { 'x-careflow-portal': 'support' };
  const path = '/auth/session';
  const sign = (handle: string, password: string) =>
    http.post(path).set(portal).send({ handle, password });
  await sign(p.handle, p.password).expect(403);
  await sign('doctor', config.passwords.doctor).expect(403);
  const enter = await sign('desk', config.passwords.desk).expect(201);
  const Cookie = enter.headers['set-cookie'][0].split(';')[0];
  assert.match(Cookie, /^__Host-careflow-support=/);
  const desk = { ...portal, Cookie };
  await http.get(path).set(desk).expect(200);
  await http
    .get(path)
    .set({ ...desk, 'x-careflow-portal': 'clinician' })
    .expect(401);
  await http
    .delete(path)
    .set({ ...desk, 'x-careflow-portal': 'patient' })
    .expect(204);
  await http.get('/support/day?date=2027-02-31').set(desk).expect(400);
  await http
    .get('/support/day?date=2027-02-01')
    .set({ ...desk, 'x-clinic': 'south' })
    .expect(403);
  await http
    .get('/support/patients/' + foreign.id)
    .set(desk)
    .expect(404);
  await http
    .get('/patients/' + p.id + '/profile')
    .set(desk)
    .expect(403);
  await http
    .get('/support/activity')
    .set((await staff('admin')).headers)
    .expect(403);
  await http
    .get('/support/activity')
    .set({ ...portal, ...(await staff('desk')).headers })
    .expect(403);
  const results = await http
    .post('/support/patients/search')
    .set(desk)
    .send({ text: '' })
    .expect(200);
  assert.deepEqual(results.body, [{ name: p.name, id: p.id, handle: p.handle }]);
  await http.delete(path).set(desk).expect(204);
  await http.get(path).set(desk).expect(401);
});

test('[SUP-001 SUP-002] Support books, moves and checks in against locked state, never disclosing clinical identifiers', async (t) => {
  const { http, config, staff, patient, db, slot } = await clinic(t, 'cloud');
  const p = await patient(),
    doctor = await staff('doctor');
  const enter = async (handle: 'desk' | 'admin') => {
    const login = await http
      .post('/auth/session')
      .set('x-careflow-portal', 'support')
      .send({ handle, password: config.passwords[handle] })
      .expect(201);
    return {
      'x-careflow-portal': 'support',
      Cookie: login.headers['set-cookie'][0].split(';')[0] as string,
    };
  };
  const desk = await enter('desk'),
    manager = await enter('admin');
  const start = Math.ceil(Date.now() / 1800000) * 1800000;
  const iso = (t: number) => new Date(t).toISOString().replace('.000Z', 'Z');
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Australia/Sydney' }).format(
    start + 1800000,
  );
  const day = () => http.get('/support/day').query({ date }).set(desk).expect(200);
  const service = (await day()).body.catalogue.services.find(
    (s: { id: string }) => s.id === 'general-consultation',
  );
  const option = service.options.find((o: { mode: string }) => o.mode === 'in_person');
  const slot1 = await slot(doctor, iso(start + 1800000));
  const slot2 = await slot(doctor, iso(start));
  await db.query('UPDATE slots SET option_ids=ARRAY[$1::uuid] WHERE id IN ($2,$3)', [
    option.id,
    slot1,
    slot2,
  ]);
  assert.ok((await day()).body.openings.some((s: { id: string }) => s.id === slot1));
  const book = { patientId: p.id, slotId: slot1, optionId: option.id, quote: option.quote };
  await http.post('/support/book').set(desk).send(book).expect(204);
  await http.post('/support/book').set(desk).send(book).expect(409);
  const details = () =>
    http
      .get('/support/patients/' + p.id)
      .set(desk)
      .expect(200);
  const { id } = (await details()).body.visits[0];
  const change = { expectedVersion: 1, reason: 'Patient request' };
  const url = '/support/visits/' + id;
  await http
    .post(url + '/move')
    .set(desk)
    .send({ ...change, slotId: slot2 })
    .expect(204);
  await http
    .post(url + '/cancel')
    .set(desk)
    .send(change)
    .expect(409);
  await http
    .post(url + '/check-in')
    .set(desk)
    .send({ expectedVersion: 1 })
    .expect(409);
  await http
    .post(url + '/check-in')
    .set(desk)
    .send({ expectedVersion: 2 })
    .expect(204);
  const detail = (await details()).body;
  assert.equal(detail.visits[0].arrived, true);
  assert.doesNotMatch(
    JSON.stringify(detail),
    /arrival_id|arrivalId|notes|profile|allergies|password|consent|intake|scribe|private/,
  );
  const cancel = () =>
    http
      .post(url + '/cancel')
      .set(desk)
      .send({ ...change, expectedVersion: 2 });
  await cancel().expect(409);
  await http
    .post(url + '/move')
    .set(desk)
    .send({ ...change, expectedVersion: 2, slotId: slot1 })
    .expect(409);
  const [arrival] = await db.query(
    'SELECT arrival_id AS "arrivalId" FROM appointments WHERE id=$1',
    [id],
  );
  await http
    .post('/appointments/' + id + '/leave')
    .set(p.headers)
    .send(arrival)
    .expect(201);
  await cancel().expect(204);
  assert.equal((await details()).body.visits[0].arrived, false);
  assert.equal((await db.query('SELECT * FROM outbox')).length, 3);
  const v = await http.post('/appointments').set(doctor.headers).send(book);
  assert.equal(v.status, 403);
  await http.post('/support/book').set(desk).send(book).expect(204);
  const next = (await details()).body.visits[0].id;
  await db.query("UPDATE appointments SET status='completed' WHERE id=$1", [next]);
  await db.query(
    "INSERT INTO invoices(clinic,appointment_id,cents,status,channel) VALUES('north',$1,$2,'paid','card')",
    [next, service.feeCents],
  );
  const invoice = '/support/invoices/' + next;
  const review = () =>
    http
      .post(invoice + '/review')
      .set(desk)
      .send({ reason: 'Refund requested' });
  await review().expect(204);
  await review().expect(409);
  const refund = (as: typeof desk) =>
    http
      .post(invoice + '/refund')
      .set(as)
      .send({ reason: 'Duplicate charge' });
  await refund(desk).expect(403);
  await http
    .post(invoice + '/resolve')
    .set(desk)
    .expect(403);
  await http
    .post(invoice + '/resolve')
    .set(manager)
    .expect(204);
  await db.query(
    'UPDATE invoices SET stripe_attempt=$2,stripe_session=$3,stripe_payment=$4 WHERE appointment_id=$1',
    [next, randomUUID(), 'synthetic_session', 'synthetic_intent'],
  );
  await refund(manager).expect(409);
  const bills = await http.get('/support/invoices').set(desk).expect(200);
  assert.doesNotMatch(JSON.stringify(bills.body), /synthetic_session|synthetic_intent/);
  await db.query(
    'UPDATE invoices SET stripe_attempt=null,stripe_session=null,stripe_payment=null WHERE appointment_id=$1',
    [next],
  );
  const results = await Promise.all([refund(manager), refund(manager)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [204, 409]);
  const feed = await http.get('/support/activity').set(desk).expect(200);
  assert.equal(feed.body[0].reason, 'Duplicate charge');
  assert.equal(
    feed.body.filter((a: { action: string }) => a.action === 'refund.simulate').length,
    1,
  );
});
