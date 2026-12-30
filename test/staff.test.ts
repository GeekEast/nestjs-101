import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { clinic } from './clinic';

async function setup(t: TestContext) {
  const c = await clinic(t, 'care', 'authorization-lab');
  const account = async (handle: 'desk' | 'admin', site = 'north') => {
    const headers = { 'x-careflow-portal': 'support', 'x-clinic': site };
    const res = await c.http
      .post('/auth/session')
      .set(headers)
      .send({ handle, password: c.config.passwords[handle] })
      .expect(201);
    return { ...headers, Cookie: res.headers['set-cookie'][0].split(';')[0] as string };
  };
  const manager = await account('admin');
  const roster = () => c.http.get('/support/staff').set(manager);
  const change = (id: string, action: string, expectedRevision: number, by = manager) =>
    c.http
      .post('/support/staff/' + id + '/access')
      .set(by)
      .send({ action, expectedRevision });
  const invite = (input: object) =>
    c.http.post('/support/staff/invite').set(manager).send(input);
  return { ...c, account, manager, roster, change, invite };
}
test('[IAM-019] manager actions stay clinic scoped and revoke staff access without losing history', async (t) => {
  const { http, account, staff, register, roster, db, change, manager } = await setup(t);
  const desk = await account('desk'),
    south = await account('desk', 'south');
  const local = await staff('desk');
  const foreign = await staff('desk', 'south');
  const patient = await register();
  await http.get('/support/staff').set(desk).expect(403);
  await http
    .get('/support/staff')
    .set({ ...manager, 'x-clinic': 'south' })
    .expect(403);
  await http
    .get('/support/staff')
    .set((await staff('admin')).headers)
    .expect(403);
  await change(local.id, 'make_manager', 1, desk).expect(403);
  await change((await staff('admin')).id, 'suspend', 1).expect(403);
  await change(patient.id, 'suspend', 1).expect(404);
  await change(foreign.id, 'suspend', 1).expect(404);
  const view = await roster().expect(200);
  assert.doesNotMatch(view.text, /issuer|subject|password|profile|allergies|account_id/);
  assert.ok(!view.text.includes(patient.id) && !view.text.includes(foreign.id));
  await db.query('DELETE FROM authorization_outbox');
  const responses = await Promise.all([
    change(local.id, 'suspend', 1),
    change(local.id, 'suspend', 1),
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [204, 409]);
  assert.equal((await db.query('SELECT * FROM authorization_outbox')).length, 1);
  await http.get('/auth/session').set(desk).expect(401);
  await http.get('/auth/session').set(south).expect(200);
  await change(local.id, 'restore', 2).expect(204);
  await http.get('/auth/session').set(desk).expect(401);
  await http.get('/audit').set(local.headers).expect(401);
  const restored = await account('desk');
  await change(local.id, 'make_manager', 3).expect(204);
  await http.get('/auth/session').set(restored).expect(401);
  const promoted = await account('desk');
  await http.get('/support/staff').set(promoted).expect(200);
  await change(local.id, 'make_reception', 4).expect(204);
  await http.get('/support/staff').set(promoted).expect(401);
  await change(local.id, 'remove', 5).expect(400);
  await change(local.id, 'suspend', 5).expect(204);
  await change(local.id, 'remove', 6).expect(204);
  await change(local.id, 'restore', 7).expect(409);
  const { body } = await roster().expect(200);
  assert.equal(body.changes.length, 6);
  assert.equal(body.changes[0].action, 'staff.remove');
  assert.equal(
    (await db.query('SELECT access_state FROM members WHERE id=$1', [local.id]))[0]
      .access_state,
    'removed',
  );
});
test('[IAM-019] concurrent managers cannot suspend each other and leave the clinic locked out', async (t) => {
  const { staff, account, change, db } = await setup(t);
  const first = await staff('admin');
  const second = await staff('desk');
  await change(second.id, 'make_manager', 1).expect(204);
  const other = await account('desk');
  const results = await Promise.all([
    change(second.id, 'suspend', 2),
    change(first.id, 'suspend', 1, other),
  ]);
  const statuses = results.map((response) => response.status).sort();
  assert.ok(statuses[0] === 204 && [401, 403].includes(statuses[1]));
  const active = await db.query(
    "SELECT id FROM members WHERE id IN ($1,$2) AND access_state='active' AND role='admin'",
    [first.id, second.id],
  );
  assert.equal(active.length, 1);
});
test('[IAM-020] an invitation never grants access and only verified operator binding activates it', async (t) => {
  const { invite, roster, change, db, http, manager } = await setup(t);
  const input = { name: 'Jamie Rivers', role: 'receptionist', requestId: randomUUID() };
  await invite({ ...input, subject: 'auth0|forged' }).expect(400);
  await invite({ ...input, role: 'patient' }).expect(400);
  await invite(input).expect(204);
  await invite(input).expect(204);
  await invite({ ...input, role: 'admin' }).expect(409);
  const { body } = await roster().expect(200);
  assert.equal(body.changes.length, 1);
  const id = body.changes[0].target;
  await change(id, 'restore', 1).expect(400);
  await change(id, 'make_manager', 1).expect(400);
  const activate = (site = 'north', role = input.role, subject = 'auth0|synthetic') =>
    db.query("SELECT bind_staff_invitation($1,$2,$3,'https://identity.example.invalid/',$4)", [
      site,
      id,
      role,
      subject,
    ]);
  await assert.rejects(activate('south'));
  await assert.rejects(activate('north', 'admin'));
  await assert.rejects(activate('north', input.role, 'dev-e2e:synthetic'));
  await activate();
  await assert.rejects(activate());
  const ready = await http.get('/support/staff').set(manager).expect(200);
  assert.equal(ready.body.changes[0].action, 'staff.activated');
  assert.ok(!ready.text.includes('auth0|'));
  await invite({ ...input, requestId: randomUUID() }).expect(204);
  const next = (await roster()).body.changes[0].target;
  await change(next, 'withdraw', 1).expect(204);
  await assert.rejects(
    db.query(
      "SELECT bind_staff_invitation('north',$1,'receptionist','https://identity.example.invalid/','auth0|next')",
      [next],
    ),
  );
});
test('[IAM-019] stopping a clinician blocks new bookings even with a saved slot id', async (t) => {
  const { change, staff, slot, patient, http } = await setup(t);
  const doctor = await staff('doctor'),
    p = await patient();
  const slotId = await slot(doctor);
  await change(doctor.id, 'make_manager', 1).expect(400);
  await change(doctor.id, 'suspend', 1).expect(204);
  await http
    .get('/slots')
    .set(p.headers)
    .expect(200)
    .expect((res) => {
      assert.ok(!res.text.includes(slotId));
    });
  const result = await http
    .post('/appointments')
    .set(p.headers)
    .set('Idempotency-Key', randomUUID())
    .send({ patientId: p.id, slotId });
  assert.equal(result.status, 404);
});
