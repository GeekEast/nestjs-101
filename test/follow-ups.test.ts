import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notificationActivities } from '@careflow/api';
import { clinic, startConsultation } from './clinic';

async function setup(t: import('node:test').TestContext) {
  const c = await clinic(t, 'care');
  const { http, patient, staff, config } = c;
  const owner = await patient(),
    doctor = await staff('doctor'),
    peer = await staff('second');
  const { id, base } = await startConsultation(c, doctor, owner, '2099-01-01T04:00:00Z');
  await http
    .post(base + '/notes')
    .set(doctor.headers)
    .send({
      notes: 'Private notes',
      summary: 'Shared text',
      followUp: 'Bring diary',
      expectedRevision: 0,
    })
    .expect(201);
  const portal = { 'x-careflow-portal': 'support' };
  const login = await http
    .post('/auth/session')
    .set(portal)
    .send({ handle: 'desk', password: config.passwords.desk })
    .expect(201);
  const desk = { ...portal, Cookie: login.headers['set-cookie'][0].split(';')[0] as string };
  const plan = { from: '2099-01-02', to: '2099-01-04', anyDoctor: false, modes: ['video'] };
  const finish = (data = plan) =>
    http
      .post(base + '/complete-with-follow-up')
      .set(doctor.headers)
      .query({ expectedRevision: 1 })
      .send(data);
  return { ...c, owner, doctor, peer, desk, plan, finish, id, path: '/follow-ups/' + id };
}

test('[FUP-001] one reviewed return per consultation, scoped choices and atomic booking across portals', async (t) => {
  const { http, db, owner, doctor, peer, desk, plan, finish, id, path, patient } =
    await setup(t);
  await finish({ ...plan, modes: [] }).expect(400);
  await finish({ ...plan, to: '2099-01-01' }).expect(409);
  assert.equal((await db.query('SELECT * FROM invoices')).length, 0);
  await finish().expect(201);
  await finish().expect(409);
  await db.undoLastMigration(); // File maintenance functions.
  await db.undoLastMigration(); // No visit file history.
  await db.undoLastMigration(); // No cancellation list history.
  await db.undoLastMigration(); // Derived message revision.
  await db.undoLastMigration(); // No clinical cover or safety reminders.
  await db.undoLastMigration(); // Empty continuity inbox.
  await assert.rejects(db.undoLastMigration(), /Cannot remove follow-up plans/);
  await db.runMigrations();
  const list = async (headers: Record<string, string>) =>
    (await http.get('/follow-ups').set(headers).expect(200)).body;
  assert.equal((await list(owner.headers))[0].instructions, 'Bring diary');
  for (const actor of [await patient(), peer, await patient('south')])
    assert.deepEqual(await list(actor.headers), []);
  await http.get('/follow-ups').set(desk).expect(403);
  await http
    .post(path)
    .set(owner.headers)
    .send({ action: 'withdraw', revision: 1 })
    .expect(403);
  await http.post(path).set(owner.headers).send({ action: 'help', revision: 1 }).expect(204);
  const queue = async () => (await http.get('/support/follow-ups').set(desk).expect(200)).body;
  assert.equal((await queue())[0].source, id);
  assert.doesNotMatch(JSON.stringify(await queue()), /Private notes|Bring diary|Shared text/);
  await http
    .post('/support' + path)
    .set(desk)
    .send({ action: 'withdraw', revision: 2 })
    .expect(403);
  const [video, phone] = (await http.get('/care-catalogue').set(owner.headers)).body.services[0]
    .options;
  for (const actor of [doctor, peer])
    await http
      .post('/clinician/availability')
      .set(actor.headers)
      .send({
        startsAt: '2099-01-02T09:00:00Z',
        endsAt: '2099-01-02T10:00:00Z',
        optionIds: [video.id, phone.id],
      })
      .expect(201);
  const openings = (
    await http
      .get(path + '/times')
      .set(owner.headers)
      .query({ from: plan.from })
      .expect(200)
  ).body;
  assert.equal(openings.length, 2);
  assert.ok(
    openings.every(
      (o: { doctorId: string; mode: string }) => o.doctorId === doctor.id && o.mode === 'video',
    ),
  );
  const booking = {
    patientId: owner.id,
    optionId: video.id,
    quote: video.quote,
    slotId: openings[0].slotId,
    revision: 2,
    acceptOutside: false,
  };
  await http
    .post(path + '/book')
    .set(owner.headers)
    .send({ ...booking, optionId: phone.id, quote: phone.quote })
    .expect(409);
  const responses = await Promise.all([
    http
      .post(path + '/book')
      .set(owner.headers)
      .send(booking),
    http
      .post('/support' + path + '/book')
      .set(desk)
      .send({ ...booking, slotId: openings[1].slotId }),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [204, 409]);
  const [linked] = await list(owner.headers);
  assert.equal(linked.state, 'booked');
  assert.equal((await queue()).length, 0);
  assert.equal((await db.query('SELECT * FROM appointments')).length, 2);
  await http
    .post('/appointments/' + linked.booking + '/cancel')
    .set(owner.headers)
    .expect(201);
  assert.equal((await list(owner.headers))[0].state, 'open');
  await http
    .post(path)
    .set(doctor.headers)
    .send({
      action: 'edit',
      plan: { ...plan, from: '2099-01-04', anyDoctor: true },
      revision: 4,
    })
    .expect(204);
  await http
    .post(path + '/book')
    .set(owner.headers)
    .send({ ...booking, revision: 5 })
    .expect(409);
  const book = () =>
    http
      .post(path + '/book')
      .set(owner.headers)
      .set('Idempotency-Key', 'same-click')
      .send({ ...booking, revision: 5, acceptOutside: true });
  await book().expect(204);
  await book().expect(204);
  const [view] = await list(doctor.headers);
  assert.equal(view.events[0].outside, true);
  const url = '/appointments/' + view.booking;
  await http
    .post(url + '/reschedule')
    .set(owner.headers)
    .send({ slotId: openings[1].slotId, expectedVersion: 1 })
    .expect(201);
  assert.equal((await list(doctor.headers))[0].startsAt, openings[1].startsAt);
  const arrival = (
    await http
      .post(url + '/check-in')
      .set(owner.headers)
      .send({ expectedVersion: 2 })
      .expect(201)
  ).body;
  await http
    .post(url + '/call')
    .set(doctor.headers)
    .send(arrival)
    .expect(201);
  await http
    .post(url + '/start')
    .set(doctor.headers)
    .expect(201);
  await http
    .post(url + '/notes')
    .set(doctor.headers)
    .send({ notes: 'Private notes', summary: 'Shared', expectedRevision: 0 })
    .expect(201);
  await http
    .post(url + '/complete')
    .set(doctor.headers)
    .query({ expectedRevision: 1 })
    .expect(201);
  assert.equal((await list(doctor.headers))[0].state, 'completed');
});

test('[FUP-002] recall preferences, overdue work, contact outcomes, withdrawal and stale delivery', async (t) => {
  const { config, http, db, owner, doctor, peer, desk, finish, path } = await setup(t);
  config.notifications = true;
  await finish().expect(201);
  const a = notificationActivities(db, {
    found: async () => false,
    send: async () => assert.fail('stale reminder sent'),
  });
  assert.deepEqual(await a.recalls(), []);
  await db.query('UPDATE follow_ups SET first_day=current_date-5,last_day=current_date-2');
  const queue = () => http.get('/support/follow-ups').set(desk).expect(200);
  assert.equal((await queue()).body.length, 1);
  const contact = (action: string, revision: number, callback?: string) =>
    http
      .post('/support' + path)
      .set(desk)
      .send({ action, revision, callback });
  await contact('callback', 1, '2020-01-01').expect(409);
  await contact('unreachable', 1, '2099-01-02').expect(204);
  await contact('callback', 1, '2099-01-03').expect(409);
  await contact('review', 2).expect(204);
  const prefs = (reminders: boolean, revision: number) =>
    http
      .put('/notifications/preferences')
      .set(owner.headers)
      .send({ reminders, revision, email: true })
      .expect(200);
  await prefs(false, 0);
  assert.deepEqual(await a.recalls(), []);
  await prefs(true, 1);
  const [receipt] = await a.recalls();
  assert.ok(receipt);
  assert.deepEqual(await a.recalls(), [receipt]);
  const inbox = () => http.get('/notifications/inbox').set(owner.headers).expect(200);
  assert.equal((await inbox()).body.items[0].kind, 'recall');
  assert.equal((await http.get('/notifications').set(owner.headers)).body.unread, 0);
  await contact('decline', 3).expect(204);
  await a.capture(receipt);
  assert.equal((await inbox()).body.unread, 0);
  assert.equal((await queue()).body.length, 0);
  await http.post(path).set(peer.headers).send({ action: 'reopen', revision: 4 }).expect(404);
  await http.post(path).set(doctor.headers).send({ action: 'reopen', revision: 4 }).expect(204);
  await http
    .post(path)
    .set(owner.headers)
    .send({ action: 'decline', revision: 5, reason: 'elsewhere' })
    .expect(204);
  await http.post(path).set(doctor.headers).send({ action: 'reopen', revision: 6 }).expect(204);
  await http
    .post(path)
    .set(doctor.headers)
    .send({ action: 'withdraw', revision: 7 })
    .expect(204);
  assert.equal((await queue()).body.length, 0);
  assert.deepEqual(await a.recalls(), []);
});
