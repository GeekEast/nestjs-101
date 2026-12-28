import { randomUUID } from 'node:crypto';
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
test('[IAM-006] versioned entries, explicit negative allergy checks and live directional sharing', async (t) => {
  const c = await clinic(t, 'care');
  const { http, staff, register, db } = c;
  const member = await register();
  const login = async (site: string) => {
    const { body } = await http
      .post('/auth/token')
      .set('x-clinic', site)
      .send({ handle: member.handle, password: member.password })
      .expect(201);
    return {
      id: body.actor.id as string,
      headers: { Authorization: 'Bearer ' + body.token, 'x-clinic': site },
    };
  };
  const p = await login('north'),
    doctor = await staff('doctor'),
    other = await staff('second'),
    south = await staff('doctor', 'south');
  const path = '/medical-record';
  const first = await start(c, doctor, p, '2099-02-01T11:00:00Z');
  const api = (u: User, suffix: string, input: object) =>
    http
      .post(path + suffix)
      .set(u.headers)
      .send(input);
  const read = async (u: User, appointmentId?: string) =>
    (await http.get(path).query({ appointmentId }).set(u.headers).expect(200)).body;
  const entry = {
    appointmentId: first.id,
    entryId: randomUUID(),
    kind: 'allergy',
    label: 'Synthetic allergen',
    detail: 'Example reaction',
    status: 'active',
    severity: 'moderate',
    verification: 'confirmed',
    source: 'patient',
    expectedRevision: 0,
  };
  const post = (data: object) => api(doctor, '/entries', data);
  const check = { appointmentId: first.id, status: 'none-known', expectedRevision: 0 };
  await api(p, '/entries', entry).expect(403);
  await api(other, '/entries', entry).expect(404);
  await api(doctor, '/allergy-review', check).expect(201);
  assert.equal((await read(p)).allergyStatus, 'none-known');
  await post({ ...entry, kind: 'medication' }).expect(400);
  await post({ ...entry, severity: undefined }).expect(400);
  const race = await Promise.all([post(entry), post(entry)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  const current = await read(p);
  assert.equal(current.allergyStatus, 'recorded');
  assert.equal(current.items[0].revision, 1);
  await api(doctor, '/allergy-review', { ...check, expectedRevision: 2 }).expect(409);
  const correction = {
    ...entry,
    expectedRevision: 1,
    reason: 'Reviewed with patient',
    severity: 'severe',
  };
  await post({ ...correction, reason: '' }).expect(400);
  await post({ ...correction, kind: 'condition', severity: undefined }).expect(409);
  await post(correction).expect(201);
  const problem = {
    ...entry,
    kind: 'condition',
    label: 'Example problem',
    entryId: randomUUID(),
    severity: undefined,
    verification: 'provisional',
  };
  await post(problem).expect(201);
  const drug = {
    ...problem,
    entryId: randomUUID(),
    kind: 'medication',
    label: 'Example medicine',
    verification: 'confirmed',
  };
  await post(drug).expect(201);
  await post({
    ...drug,
    status: 'stopped',
    expectedRevision: 1,
    reason: 'No longer taken',
  }).expect(201);
  assert.equal((await read(p)).items.length, 3);
  const revisions = (
    await http
      .get(path + '/timeline')
      .query({ entryId: entry.entryId })
      .set(p.headers)
      .expect(200)
  ).body.items;
  assert.deepEqual(
    revisions.map((r: { severity: string }) => r.severity),
    ['severe', 'moderate'],
  );
  await first.complete();
  await post({ ...correction, expectedRevision: 2 }).expect(403);
  await api(p, '/join', { clinic: 'south' }).expect(201);
  const sp = await login('south'),
    second = await start(c, south, sp, '2099-02-02T11:00:00Z');
  const shared = async () => (await read(south, second.id)).shared;
  assert.deepEqual(await shared(), []);
  const enable = { clinic: 'south', enabled: true, expectedRevision: 0 };
  await api(p, '/sharing', enable).expect(201);
  assert.deepEqual((await read(sp)).items, []);
  const items = await shared();
  assert.equal(items.length, 1);
  assert.equal(items[0].label, entry.label);
  assert.deepEqual(Object.keys(items[0]).sort(), [
    'detail',
    'kind',
    'label',
    'recordedAt',
    'severity',
  ]);
  assert.deepEqual((await read(south, second.id)).recent, []);
  await api(p, '/sharing', { ...enable, enabled: false, expectedRevision: 1 }).expect(201);
  await api(p, '/sharing', enable).expect(409);
  assert.deepEqual(await shared(), []);
  await second.complete();
  const follow = await start(c, other, p, '2099-02-03T11:00:00Z');
  const edit = {
    ...correction,
    appointmentId: follow.id,
    expectedRevision: 2,
    status: 'entered-in-error',
  };
  await api(other, '/entries', edit).expect(201);
  const updated = await read(p);
  assert.equal(updated.allergyStatus, 'unknown');
  await api(other, '/allergy-review', { ...check, appointmentId: follow.id }).expect(409);
  await api(other, '/allergy-review', {
    ...check,
    appointmentId: follow.id,
    expectedRevision: updated.allergyRevision,
  }).expect(201);
  assert.equal((await read(p)).allergyStatus, 'none-known');
  const log = await db.query('SELECT action,target FROM audit');
  assert(log.some((r: { action: string }) => r.action === 'record.shared.read'));
  for (const rows of [log, await db.query('SELECT payload FROM facts')])
    assert(!JSON.stringify(rows).includes(entry.label));
});
test('[CLN-007] an audit failure rolls back the snapshot, revision and allergy check together', async (t) => {
  const c = await clinic(t, 'care');
  const { http, staff, patient, db } = c;
  const p = await patient(),
    doctor = await staff('doctor');
  const { id } = await start(c, doctor, p, '2099-05-05T01:00:00Z');
  await db.query(
    "ALTER TABLE audit ADD CONSTRAINT fail_record CHECK(action <> 'record.review')",
  );
  const check = () =>
    http
      .post('/medical-record/allergy-review')
      .set(doctor.headers)
      .send({ appointmentId: id, expectedRevision: 0, status: 'none-known' });
  await check().expect(500);
  const record = (await http.get('/medical-record').set(p.headers).expect(200)).body;
  assert.equal(record.allergyRevision, 0);
  assert.equal(record.allergyStatus, 'unknown');
  assert.deepEqual(await db.query('SELECT 1 FROM medical_record_revisions'), []);
  await db.query('ALTER TABLE audit DROP CONSTRAINT fail_record');
  await check().expect(201);
  await check().expect(409);
});
