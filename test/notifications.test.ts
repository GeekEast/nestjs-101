import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forwardNotification, notificationActivities } from '@careflow/api';
import { clinic } from './clinic';

test('[EVT-005] Temporal claims survive lost acknowledgements, independently of SQS. Only current appointments can notify their owner', async (t) => {
  const { config, db, http, patient, staff, slot } = await clinic(t, 'care');
  config.notifications = true;
  const doctor = await staff('doctor'),
    p = await patient(),
    other = await patient(),
    south = await patient('south');
  const slotId = await slot(doctor);
  const move = await slot(doctor, '2099-01-02T09:00:00Z');
  const {
    body: { id },
  } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ slotId, patientId: p.id })
    .expect(201);
  const key = { appointmentId: id, clinic: 'north', version: 1 };
  let calls = 0;
  const seen = new Set<string>();
  const a = notificationActivities(db, {
    found: async (id) => seen.has(id),
    send: async (m) => {
      calls++;
      seen.add(m.Tags[0].slice(3));
      throw Error('lost mail receipt');
    },
  });
  await assert.rejects(
    forwardNotification(db, async (c) => {
      assert.deepEqual(c, key);
      throw Error('lost Temporal acknowledgement');
    }),
  );
  assert.equal(await forwardNotification(db, async () => assert.fail()), false);
  await db.query('UPDATE notification_outbox SET available_at=now()');
  await forwardNotification(db, async (c) => assert.deepEqual(c, key));
  assert.equal((await db.query('SELECT sent_at FROM outbox'))[0].sent_at, null);
  const both = await Promise.all([a.notify(key, 'booked'), a.notify(key, 'booked')]);
  assert.ok(both[0]);
  assert.equal(both[0], both[1]);
  await assert.rejects(a.capture(both[0]));
  await a.capture(both[0]);
  assert.equal(calls, 1);
  const feed = async (user: typeof p = p) =>
    (await http.get('/notifications').set(user.headers).expect(200)).body;
  assert.equal((await feed()).unread, 1);
  assert.equal((await feed()).items[0].email, 'captured');
  await http.get('/notifications').set(doctor.headers).expect(403);
  for (const x of [other, south]) {
    assert.equal((await feed(x)).total, 0);
    await http
      .post('/notifications/' + both[0] + '/read')
      .set(x.headers)
      .expect(404);
  }
  for (let i = 0; i < 2; i++)
    await http
      .post('/notifications/' + both[0] + '/read')
      .set(p.headers)
      .expect(204);
  assert.equal((await feed()).unread, 0);
  const prefs = { email: false, reminders: false, revision: 0 };
  const save = () => http.put('/notifications/preferences').set(p.headers).send(prefs);
  await save().expect(200);
  await save().expect(409);
  assert.equal((await feed(other)).preferences.email, true);
  await http
    .post('/appointments/' + id + '/reschedule')
    .set(p.headers)
    .send({ slotId: move, expectedVersion: 1 })
    .expect(201);
  assert.equal(await a.plan(key), null);
  assert.equal(await a.notify(key, 'booked'), null);
  // Even an uncertain receipt from the previous booking must disappear from Support.
  await db.query("UPDATE notifications SET email='uncertain' WHERE id=$1", [both[0]]);
  const portal = { 'x-careflow-portal': 'support' };
  const login = await http
    .post('/auth/session')
    .set(portal)
    .send({ handle: 'desk', password: config.passwords.desk })
    .expect(201);
  const desk = { ...portal, Cookie: login.headers['set-cookie'][0].split(';')[0] as string };
  await http
    .post('/support/messages/' + both[0] + '/retry')
    .set(desk)
    .expect(404);
  const details = await http
    .get('/support/patients/' + p.id)
    .set(desk)
    .expect(200);
  assert.deepEqual(details.body.visits[0].messages, []);
  assert.equal(calls, 1);
  const moved = { ...key, version: 2 };
  await a.notify(moved, 'rescheduled');
  assert.equal((await feed()).items[0].email, 'off');
  await http
    .post('/appointments/' + id + '/cancel')
    .set(p.headers)
    .expect(201);
  assert.equal(await a.notify(moved, 'soon'), null);
  await a.notify({ ...key, version: 3 }, 'cancelled');
  const after = await feed();
  assert.deepEqual(
    after.items.map((n: { kind: string }) => n.kind),
    ['cancelled', 'rescheduled', 'booked'],
  );
  await http.post('/notifications/read').set(p.headers).expect(204);
  assert.equal((await feed()).unread, 0);
});

test('[EVT-005] reminder windows apply current preferences at insertion and again before mail reservation', async (t) => {
  const { config, http, db, patient, staff, slot } = await clinic(t, 'care');
  const p = await patient();
  await http.get('/notifications').set(p.headers).expect(404);
  config.notifications = true;
  const slotId = await slot(await staff('doctor'));
  const { body: visit } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ slotId, patientId: p.id })
    .expect(201);
  const a = notificationActivities(db, {
    found: async () => false,
    send: async () => assert.fail('email disabled'),
  });
  const key = { appointmentId: visit.id, clinic: 'north', version: 1 };
  const start = Date.parse(visit.startsAt);
  const now = t.mock.method(Date, 'now', () => start - 86400000);
  const receipt = await a.notify(key, 'day');
  assert.ok(receipt);
  now.mock.restore();
  await http
    .put('/notifications/preferences')
    .set(p.headers)
    .send({ email: false, reminders: false, revision: 0 })
    .expect(200);
  const later = t.mock.method(Date, 'now', () => start - 900000);
  await a.capture(receipt);
  assert.equal(await a.notify(key, 'soon'), null);
  later.mock.restore();
  const { body: feed } = await http.get('/notifications').set(p.headers).expect(200);
  assert.equal(feed.total, 1);
  assert.equal(feed.items[0].email, 'skipped');
  await http
    .put('/notifications/preferences')
    .set(p.headers)
    .send({ email: true, reminders: true, revision: 1 })
    .expect(200);
  const deadline = t.mock.method(Date, 'now', () => start - 900000);
  assert.ok(await a.notify(key, 'soon'));
  deadline.mock.restore();
});
