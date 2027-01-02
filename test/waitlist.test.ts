import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { notificationActivities } from '@careflow/api';
import fc from 'fast-check';
import { clinic } from './clinic';

async function setup(t: TestContext) {
  const c = await clinic(t, 'care');
  const { http, patient, staff, config } = c;
  const owner = await patient(),
    first = await patient(),
    second = await patient(),
    doctor = await staff('doctor');
  const get = async (who: typeof first) =>
    (await http.get('/waitlist').set(who.headers).expect(200)).body.entries[0];
  const [video, phone] = (await http.get('/care-catalogue').set(owner.headers).expect(200)).body
    .services[0].options;
  const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  await http
    .post('/clinician/availability')
    .set(doctor.headers)
    .send({
      startsAt: day + 'T03:00:00Z',
      endsAt: day + 'T04:00:00Z',
      optionIds: [video.id, phone.id],
    })
    .expect(201);
  const openings = async () =>
    (await http.get('/slots').set(owner.headers).query({ optionId: video.id }).expect(200))
      .body;
  const [slot, later] = await openings();
  const input = { slotId: slot.id, optionId: video.id, quote: video.quote };
  const booked = (
    await http
      .post('/appointments')
      .set(owner.headers)
      .send({ ...input, patientId: owner.id })
      .expect(201)
  ).body;
  const cancel = () =>
    http
      .post('/appointments/' + booked.id + '/cancel')
      .set(owner.headers)
      .expect(201);
  const join = (who: typeof first, options = {}) =>
    http
      .post('/waitlist')
      .set(who.headers)
      .send({ days: 7, optionId: video.id, period: 'any', ...options });
  const accept = (who: typeof first, id: string, key = 'confirm', body = input) =>
    http
      .post('/waitlist/' + id + '/accept')
      .set(who.headers)
      .set('idempotency-key', key)
      .send(body);
  const portal = { 'x-careflow-portal': 'support' };
  const login = await http
    .post('/auth/session')
    .set(portal)
    .send({ handle: 'desk', password: config.passwords.desk })
    .expect(201);
  const desk = { ...portal, Cookie: login.headers['set-cookie'][0].split(';')[0] as string };
  const queue = async () => (await http.get('/support/waitlist').set(desk).expect(200)).body;
  return {
    ...c,
    owner,
    first,
    second,
    doctor,
    desk,
    queue,
    slot,
    later,
    booked,
    day,
    input,
    join,
    accept,
    cancel,
    get,
    openings,
  };
}

test('[SCH-010] a released time is private, scoped and accepted once with the reviewed fee', async (t) => {
  const {
    http,
    db,
    first,
    second,
    doctor,
    patient,
    join,
    accept,
    input,
    get,
    queue,
    cancel,
    slot,
    day,
    openings,
  } = await setup(t);
  const foreign = await patient('south');
  await join(foreign).expect(404);
  await join(first, { days: 0 }).expect(400);
  await join(first, { doctorId: doctor.id, period: 'afternoon' }).expect(204);
  await join(first).expect(409);
  await join(second).expect(204);
  await http.get('/waitlist').set(doctor.headers).expect(403);
  const before = await get(first);
  assert.equal(before.state, 'waiting');
  await cancel();
  const offer = await get(first);
  assert.equal(offer.state, 'offered');
  assert.equal(offer.patient, undefined);
  assert.equal((await queue()).offered, 1);
  assert.equal((await openings()).length, 1);
  const week = (
    await http
      .get('/clinician/availability')
      .set(doctor.headers)
      .query({ from: day })
      .expect(200)
  ).body;
  assert.equal(week[0].held, true);
  assert.equal(week[0].patientName, null);
  await http
    .delete('/clinician/availability/' + slot.id)
    .set(doctor.headers)
    .expect(409);
  await http
    .post('/appointments')
    .set(second.headers)
    .send({ ...input, patientId: second.id })
    .expect(409);
  await http
    .post('/waitlist/' + before.id + '/leave')
    .set(first.headers)
    .send({ state: 'waiting' })
    .expect(409);
  await accept(second, offer.id).expect(409);
  await accept(foreign, offer.id).expect(404);
  await accept(first, offer.id, 'old', { ...input, quote: 'a'.repeat(64) }).expect(409);
  const claims = await Promise.all([
    accept(first, offer.id, 'a'),
    accept(first, offer.id, 'b'),
  ]);
  assert.deepEqual(claims.map((r) => r.status).sort(), [204, 409]);
  await accept(first, offer.id, claims[0].status === 204 ? 'a' : 'b').expect(204);
  assert.equal(await get(first), undefined);
  assert.equal((await get(second)).state, 'waiting');
  assert.equal((await queue()).accepted, 1);
  assert.equal(
    (await db.query("SELECT id FROM appointments WHERE status='scheduled'")).length,
    1,
  );
  assert.equal((await db.query('SELECT event_id FROM outbox')).length, 3);
  await db.undoLastMigration(); // File maintenance functions.
  await db.undoLastMigration(); // No visit file history.
  await assert.rejects(db.undoLastMigration(), /Preserve cancellation list history/);
});

test('[SCH-010] duplicate timers, stale decisions and manual release never transfer acceptance rights', async (t) => {
  const { http, db, first, second, doctor, desk, join, accept, get, queue, cancel, openings } =
    await setup(t);
  await join(first).expect(204);
  await join(second).expect(204);
  await cancel();
  const offer = await get(first);
  await db.query(
    "UPDATE cancellation_list SET deadline=now()-interval '1 second' WHERE id=$1",
    [offer.id],
  );
  await accept(first, offer.id).expect(409);
  assert.equal(await get(first), undefined);
  const tick = notificationActivities(db).checkClinicalWork;
  await Promise.all([tick(), tick()]);
  const next = await get(second);
  assert.equal(next.state, 'offered');
  assert.equal((await queue()).expired, 1);
  await accept(first, offer.id).expect(409);
  const path = '/support/waitlist/' + next.id + '/remove';
  await http.post(path).set(doctor.headers).send({ state: 'offered' }).expect(403);
  await http.post(path).set(desk).send({ state: 'offered' }).expect(204);
  assert.equal((await openings()).length, 2);
  await accept(second, next.id).expect(409);
});

test('[SCH-010] a move invites compatible patients in order and a decline hands off immediately', async (t) => {
  const { http, owner, first, second, staff, patient, join, get, booked, later } =
    await setup(t);
  const different = await patient(),
    early = await patient();
  await join(different, { doctorId: (await staff('second')).id }).expect(204);
  await join(early, { period: 'morning' }).expect(204);
  await join(first).expect(204);
  await join(second).expect(204);
  await http
    .post('/appointments/' + booked.id + '/reschedule')
    .set(owner.headers)
    .send({ slotId: later.id, expectedVersion: 1 })
    .expect(201);
  assert.equal((await get(different)).state, 'waiting');
  assert.equal((await get(early)).state, 'waiting');
  const invite = await get(first);
  assert.equal(invite.state, 'offered');
  await http
    .post('/waitlist/' + invite.id + '/leave')
    .set(first.headers)
    .send({ state: 'offered' })
    .expect(204);
  assert.equal((await get(second)).state, 'offered');
});

test('[SCH-010] missed sweeps release capacity and old decisions cannot reclaim a public booking', async (t) => {
  const { first, second, db, join, cancel, accept, get, openings, http, owner, input, queue } =
    await setup(t);
  await join(first).expect(204);
  await join(second).expect(204);
  await cancel();
  const old = await get(first);
  await db.query(
    "UPDATE cancellation_list SET deadline=now()-interval '2 minutes' WHERE id=$1",
    [old.id],
  );
  assert.equal((await openings()).length, 2);
  const fresh = (
    await http
      .post('/appointments')
      .set(owner.headers)
      .send({ ...input, patientId: owner.id })
      .expect(201)
  ).body;
  await http
    .post('/appointments/' + fresh.id + '/cancel')
    .set(owner.headers)
    .expect(201);
  const next = await get(second);
  assert.equal(next.state, 'offered');
  const tick = notificationActivities(db).checkClinicalWork;
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.constantFrom('old', 'other', 'timer'), { minLength: 1, maxLength: 5 }),
      async (attempts) => {
        await Promise.all(
          attempts.map((a) =>
            a === 'timer' ? tick() : accept(first, a === 'old' ? old.id : next.id).expect(409),
          ),
        );
        assert.equal((await get(second)).id, next.id);
        assert.equal((await queue()).expired, 1);
        assert.equal((await openings()).length, 1);
      },
    ),
    { numRuns: 10, seed: 2203 },
  );
  await join(first).expect(204);
  await db.query(
    "UPDATE cancellation_list SET deadline=now()-interval '2 minutes' WHERE id=$1",
    [next.id],
  );
  await tick();
  assert.equal((await get(first)).state, 'waiting');
  assert.equal((await openings()).length, 2);
});
