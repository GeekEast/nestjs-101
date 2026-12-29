import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { clinic } from './clinic';
import { isolatedDatabase, api } from './support';

const portal = 'x-careflow-portal';
const profile = { name: 'Morgan Reed', handle: 'p_morgan', password: randomUUID() };
const credentials = { handle: profile.handle, password: profile.password };
test('[IAM-015] a new patient first joins the selected service and keeps separate clinic records', async (t) => {
  const { app, db, http } = await clinic(t, 'care');
  const patient = request.agent(app.getHttpServer());
  const read = () => patient.get('/auth/session').set(portal, 'patient');
  await patient.post('/auth/register').set(portal, 'patient').send(profile).expect(204);
  await http.post('/auth/register').set(portal, 'patient').send(profile).expect(409);
  await http.post('/patients').set('x-clinic', 'north').send(profile).expect(409);
  const initial = (await read().expect(202)).body;
  assert.equal(initial.clinic, undefined);
  assert.equal((await db.query("SELECT id FROM members WHERE handle='p_morgan'")).length, 0);
  await patient.get('/appointments').set(portal, 'patient').expect(401);
  await patient.delete('/auth/session').set(portal, 'patient').expect(204);
  await read().expect(401);
  await patient.post('/auth/session').set(portal, 'patient').send(credentials).expect(202);
  const catalogues = (await patient.get('/auth/services').set(portal, 'patient').expect(200))
    .body;
  const south = catalogues[1].services[0].options.find(
    (o: { mode: string }) => o.mode === 'in_person',
  );
  const choose = {
    from: initial.id,
    clinic: 'south',
    join: true,
    optionId: south.id,
    quote: south.quote,
  };
  const open = (body: object) =>
    patient.post('/auth/workspace').set(portal, 'patient').send(body);
  await open({ ...choose, clinic: 'north' }).expect(409);
  await open({ ...choose, quote: 'old' }).expect(409);
  await open({ ...choose, join: false }).expect(403);
  await open(choose).expect(204);
  const member = (await read().expect(200)).body;
  assert.equal(member.clinic, 'south');
  assert.deepEqual(member.workplaces, ['south']);
  const north = catalogues[0].services[0].options[0];
  await open({
    from: member.id,
    clinic: 'north',
    optionId: north.id,
    quote: north.quote,
    join: true,
  }).expect(204);
  const next = (await read().expect(200)).body;
  assert.deepEqual(next.workplaces, ['north', 'south']);
  assert.equal(next.expiresAt, member.expiresAt);
  assert.notEqual(member.id, next.id);
  await patient
    .get('/medical-record')
    .set(portal, 'patient')
    .set('x-clinic', 'north')
    .expect(200)
    .expect((r) => assert.equal(r.body.sharing, false));
  await open({ from: next.id, clinic: 'south' }).expect(204);
  await patient
    .get('/appointments')
    .set(portal, 'patient')
    .set('x-clinic', 'north')
    .expect(403);
  await patient.delete('/auth/session').set(portal, 'patient').expect(204);
  await patient.post('/auth/session').set(portal, 'patient').send(credentials).expect(201);
  assert.equal((await read().expect(200)).body.id, next.id);
});

test('[IAM-015] equal legacy handles never combine clinic memberships', async (t) => {
  const { http } = await clinic(t, 'care');
  const second = { ...profile, password: randomUUID() };
  await http.post('/patients').set('x-clinic', 'north').send(profile).expect(201);
  await http.post('/patients').set('x-clinic', 'south').send(second).expect(201);
  await http.post('/auth/register').set(portal, 'patient').send(profile).expect(409);
  const login = await http
    .post('/auth/session')
    .set(portal, 'patient')
    .send({ ...credentials, password: second.password })
    .expect(201);
  assert.equal(login.body.clinic, 'south');
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  await http
    .post('/auth/workspace')
    .set(portal, 'patient')
    .set('Cookie', cookie)
    .send({ from: login.body.id, clinic: 'north' })
    .expect(403);
});

test('[IAM-016] clinician and support switches rotate only the active cookie and require a live link', async (t) => {
  const { config, db, cleanups } = await isolatedDatabase(t, 'care');
  config.sampleSchedule = true;
  const app = await api(config);
  cleanups.push(() => app.close());
  const http = request(app.getHttpServer());
  for (const [handle, role] of [
    ['doctor', 'clinician'],
    ['desk', 'support'],
  ] as const) {
    const login = await http
      .post('/auth/session')
      .set(portal, role)
      .send({ handle, password: config.passwords[handle] })
      .expect(201);
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    const before = (
      await http.get('/auth/session').set(portal, role).set('Cookie', cookie).expect(200)
    ).body;
    assert.deepEqual(before.workplaces, ['north', 'south']);
    const change = (body: object) =>
      http.post('/auth/workspace').set(portal, role).set('Cookie', cookie).send(body);
    await change({ from: randomUUID(), clinic: 'south' }).expect(403);
    await change({ from: before.id, clinic: 'south', join: true }).expect(400);
    const switched = await change({ from: before.id, clinic: 'south' }).expect(204);
    const current = switched.headers['set-cookie'][0].split(';')[0];
    await http.get('/auth/session').set(portal, role).set('Cookie', cookie).expect(401);
    const after = (
      await http.get('/auth/session').set(portal, role).set('Cookie', current).expect(200)
    ).body;
    assert.equal(after.clinic, 'south');
    assert.notEqual(before.id, after.id);
    assert.equal(before.expiresAt, after.expiresAt);
    await db.query('DELETE FROM staff_workplaces WHERE member_id=$1', [before.id]);
    await http
      .post('/auth/workspace')
      .set(portal, role)
      .set('Cookie', current)
      .send({ from: after.id, clinic: 'north' })
      .expect(403);
  }
});

test('[IAM-015] two competing first clinic selections create exactly one membership and retire all pre-visit cookies', async (t) => {
  const { http, db } = await clinic(t, 'care');
  const registration = await http
    .post('/auth/register')
    .set(portal, 'patient')
    .send(profile)
    .expect(204);
  const other = await http
    .post('/auth/session')
    .set(portal, 'patient')
    .send(credentials)
    .expect(202);
  const cookies = [registration, other].map((r) => r.headers['set-cookie'][0].split(';')[0]);
  const session = (cookie: string) =>
    http.get('/auth/session').set(portal, 'patient').set('Cookie', cookie);
  const from = (await session(cookies[0]).expect(202)).body.id;
  const choices = (
    await http
      .get('/auth/services')
      .set(portal, 'patient')
      .set('Cookie', cookies[0])
      .expect(200)
  ).body;
  const responses = await Promise.all(
    cookies.map((cookie, i) => {
      const choice = choices[i],
        option = choice.services[0].options[0];
      return http.post('/auth/workspace').set(portal, 'patient').set('Cookie', cookie).send({
        from,
        join: true,
        clinic: choice.organization.id,
        optionId: option.id,
        quote: option.quote,
      });
    }),
  );
  assert.equal(responses.filter((r) => r.status === 204).length, 1);
  assert.ok(responses.every((r) => [204, 401, 409].includes(r.status)));
  for (const cookie of cookies) await session(cookie).expect(401);
  assert.deepEqual(await db.query('SELECT id FROM members WHERE handle=$1', [profile.handle]), [
    { id: from },
  ]);
  assert.equal(
    (await db.query('SELECT 1 FROM medical_records WHERE account_id=$1', [from])).length,
    1,
  );
  assert.equal(
    (await db.query('SELECT 1 FROM account_sessions WHERE account_id=$1', [from])).length,
    0,
  );
});
test('[IAM-015] identical legacy passwords on independent accounts fail closed without a scope', async (t) => {
  const { http } = await clinic(t, 'care');
  for (const clinic of ['north', 'south'])
    await http.post('/patients').set('x-clinic', clinic).send(profile).expect(201);
  await http.post('/auth/session').set(portal, 'patient').send(credentials).expect(401);
});
