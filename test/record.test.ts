import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clinic } from './clinic';

test('[IAM-004] joining a second clinic does not conflate existing accounts or grant record sharing', async (t) => {
  const { http, register, staff, db } = await clinic(t, 'care');
  const member = await register();
  const creds = { handle: member.handle, password: member.password };
  const login = async (site: string) => ({
    Authorization:
      'Bearer ' +
      (await http.post('/auth/token').set('x-clinic', site).send(creds).expect(201)).body.token,
    'x-clinic': site,
  });
  const north = await login('north');
  const path = '/medical-record';
  const read = async (headers: typeof north) =>
    (await http.get(path).set(headers).expect(200)).body;
  const original = await read(north);
  assert.equal(original.linked, false);
  assert.equal(original.allergyStatus, 'unknown');
  assert.equal(original.sharing, false);
  assert(!JSON.stringify(original).includes(member.password));
  await http.get(path).set(north).set('x-clinic', 'south').expect(403);
  for (const role of ['desk', 'admin', 'doctor'] as const)
    await http
      .get(path)
      .set((await staff(role)).headers)
      .expect(403);
  await http
    .post(path + '/sharing')
    .set(north)
    .send({ clinic: 'south', enabled: true, expectedRevision: 0 })
    .expect(409);
  await http
    .post(path + '/join')
    .set(north)
    .send({ clinic: 'north' })
    .expect(400);
  await http
    .post(path + '/join')
    .set(north)
    .send({ clinic: 'south' })
    .expect(201);
  const south = await login('south');
  assert.equal((await read(south)).linked, true);
  assert.equal((await read(south)).sharing, false);
  await http
    .post(path + '/join')
    .set(north)
    .send({ clinic: 'south' })
    .expect(409);
  const [linked] = await db.query(
    'SELECT patient_id FROM medical_records WHERE account_id=$1 AND clinic=$2',
    [member.id, 'south'],
  );
  assert.notEqual(linked.patient_id, member.id);
  await http
    .get('/patients/' + member.id + '/profile')
    .set(south)
    .expect(403);
  const other = await register();
  await http
    .post('/patients')
    .set('x-clinic', 'south')
    .send({
      handle: other.handle,
      name: other.name,
      password: other.password,
      allergies: '',
      history: '',
    })
    .expect(201);

  const token = (
    await http
      .post('/auth/token')
      .set('x-clinic', 'north')
      .send({ handle: other.handle, password: other.password })
  ).body.token;
  await http
    .post(path + '/join')
    .set('Authorization', 'Bearer ' + token)
    .send({ clinic: 'south' })
    .expect(409);
  assert.equal((await read({ ...north, Authorization: 'Bearer ' + token })).linked, false);
});
type User = { id: string; headers: Record<string, string> };
async function start(
  context: Awaited<ReturnType<typeof clinic>>,
  doctor: User,
  p: User,
  time: string,
) {
  const { http, slot } = context;
  const slotId = await slot(doctor, time);
  const {
    body: { id },
  } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ slotId, patientId: p.id })
    .expect(201);
  const base = '/appointments/' + id;
  const arrival = (
    await http
      .post(base + '/check-in')
      .set(p.headers)
      .send({ expectedVersion: 1 })
      .expect(201)
  ).body;
  await http
    .post(base + '/call')
    .set(doctor.headers)
    .send(arrival)
    .expect(201);
  await http
    .post(base + '/start')
    .set(doctor.headers)
    .expect(201);
  const complete = async () => {
    await http
      .post(base + '/notes')
      .set(doctor.headers)
      .send({
        notes: 'Internal only',
        summary: 'Shared text',
        followUp: 'Review',
        expectedRevision: 0,
      })
      .expect(201);
    await http
      .post(base + '/complete')
      .set(doctor.headers)
      .query({ expectedRevision: 1 })
      .expect(201);
  };
  return { id: id as string, complete, base };
}

test('[IAM-005] a new treating clinician sees prior published summaries only during the current encounter', async (t) => {
  const c = await clinic(t, 'care');
  const { http, staff, patient } = c;
  const p = await patient(),
    a = await staff('doctor'),
    b = await staff('second');
  const first = await start(c, a, p, '2099-01-02T11:00:00Z');
  const get = (u: User, appointmentId: string, path = '') =>
    http
      .get('/medical-record' + path)
      .set(u.headers)
      .query({ appointmentId });
  await get(b, first.id).expect(404);
  await get(p, first.id).expect(403);
  await get(await staff('doctor', 'south'), first.id).expect(404);
  assert.deepEqual((await get(a, first.id).expect(200)).body.recent, []);
  await first.complete();
  await get(a, first.id).expect(403);
  const second = await start(c, b, p, '2099-01-03T11:00:00Z');
  const record = (await get(b, second.id).expect(200)).body;
  assert.equal(record.recent.length, 1);
  assert.equal(record.recent[0].detail, 'Shared text');
  assert.equal(record.recent[0].followUp, 'Review');
  assert(!JSON.stringify(record).includes('Internal only'));
  assert(!Object.hasOwn(record, 'linked'));
  const feed = (
    await get(b, second.id, '/timeline').query({ kind: 'visit', clinician: 'Mia' }).expect(200)
  ).body;
  assert.deepEqual(feed.items, record.recent);
  await http
    .get(first.base + '/chart')
    .set(b.headers)
    .expect(404);
  await second.complete();
  await get(b, second.id, '/timeline').expect(403);
  assert.equal(
    (await http.get('/medical-record').set(p.headers).expect(200)).body.recent.length,
    2,
  );
});
