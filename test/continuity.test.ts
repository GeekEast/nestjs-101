import { reconcileRefunds } from '@careflow/api';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { clinic, startConsultation } from './clinic';

async function setup(t: TestContext) {
  const c = await clinic(t, 'care');
  const doctor = await c.staff('doctor'),
    patient = await c.patient(),
    peer = await c.staff('second');
  const visit = await startConsultation(c, doctor, patient, '2099-01-02T00:00:00Z');
  await visit.complete();
  async function support(handle: 'desk' | 'admin') {
    const portal = { 'x-careflow-portal': 'support' };
    const login = await c.http
      .post('/auth/session')
      .set(portal)
      .send({ handle, password: c.config.passwords[handle] })
      .expect(201);
    return { ...portal, Cookie: login.headers['set-cookie'][0].split(';')[0] as string };
  }
  const open = (kind: string, options = {}) => ({
    id: randomUUID(),
    kind,
    visit: visit.id,
    title: 'Example',
    body: 'Private report',
    ...options,
  });
  return { ...c, owner: patient, doctor, peer, visit, support, open };
}
test('[OPS-001] clinic-scoped price revisions, occupancy and provider recovery', async (t) => {
  const { http, db, owner, support, visit } = await setup(t);
  const admin = await support('admin'),
    desk = await support('desk');
  const url = '/support/practice';
  const board = async () =>
    (
      await http
        .get(url + '?month=2099-01')
        .set(admin)
        .expect(200)
    ).body;
  await http.get(url).set(desk).expect(403);
  await http
    .get(url + '?month=2099-14')
    .set(admin)
    .expect(400);
  const { report, services } = await board();
  assert.equal(report.attended, 1);
  assert.equal(report.booked, 1);
  assert.equal(report.slots, 1);
  const edit = { ...services[0], cents: 9100 };
  await http
    .post(url + '/service')
    .set(desk)
    .send(edit)
    .expect(403);
  await http
    .post(url + '/service')
    .set(admin)
    .send(edit)
    .expect(204);
  await http
    .post(url + '/service')
    .set(admin)
    .send(edit)
    .expect(409);
  assert.equal(
    (await http.get('/care-catalogue').set(owner.headers).expect(200)).body.services[0]
      .feeCents,
    9100,
  );
  assert.equal((await board()).report.outstanding, report.outstanding);
  await db.query(
    `UPDATE invoices SET status='paid',channel='card',stripe_session='cs_test_fixture',stripe_attempt=gen_random_uuid(),stripe_payment='pi_fixture',review_reason='Duplicate charge' WHERE appointment_id=$1`,
    [visit.id],
  );
  const request = async (retry: boolean) =>
    http
      .post(url + '/refund/' + visit.id)
      .set(admin)
      .send({ retry });
  assert.equal((await request(false)).status, 503);
  await http
    .post(url + '/refund/' + visit.id)
    .set(desk)
    .send({ retry: false })
    .expect(403);
  await db.query(
    `INSERT INTO refund_orders(clinic,visit,request_id,requested_by,state) SELECT clinic,$1,gen_random_uuid(),id,'queued' FROM members WHERE handle='admin' AND clinic='north'`,
    [visit.id],
  );
  const keys: string[] = [];
  await reconcileRefunds(db, {
    async refund(o) {
      keys.push(o.request);
      throw Error('response lost');
    },
  });
  assert.equal((await board()).reviews[0].state, 'exception');
  await db.query("UPDATE refund_orders SET state='queued',check_after=NULL");
  const recover = () =>
    reconcileRefunds(db, {
      async refund(o) {
        keys.push(o.request);
        return { id: 're_example', state: 'succeeded' };
      },
    });
  await Promise.all([recover(), recover()]);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  const after = await board();
  assert.equal(after.report.refunded, report.outstanding);
  assert.equal(after.report.collected, 0);
  assert.equal(after.reviews.length, 0);
});

const path = '/continuity';
test('[CNT-001] clinical threads, text reports and reception have disjoint access and versioned reads', async (t) => {
  const { http, owner, doctor, peer, patient, support, open, db } = await setup(t);
  const desk = await support('desk'),
    msg = open('message'),
    file = open('document'),
    admin = open('reception');
  for (const data of [msg, file, admin])
    await http.post(path).set(owner.headers).send(data).expect(204);
  await http
    .post(path)
    .set((await patient()).headers)
    .send(open('message'))
    .expect(404);
  await http.post(path).set(owner.headers).send(open('task')).expect(403);
  await http
    .post(path)
    .set(owner.headers)
    .send(open('document', { body: ' '.repeat(10) }))
    .expect(400);
  for (const h of [peer.headers, (await patient('south')).headers, (await patient()).headers]) {
    await http
      .get(path + '/' + file.id)
      .set(h)
      .expect(404);
    assert.deepEqual((await http.get(path).set(h).expect(200)).body.items, []);
  }
  const reception = '/support' + path;
  await http
    .get(reception + '/' + msg.id)
    .set(desk)
    .expect(404);
  await http
    .get(path + '/' + admin.id)
    .set(doctor.headers)
    .expect(404);
  const queue = (await http.get(reception).set(desk).expect(200)).body;
  assert.deepEqual(
    queue.items.map((i: { id: string }) => i.id),
    [admin.id],
  );
  await http
    .post(reception + '/' + admin.id)
    .set(desk)
    .send({ action: 'reply', body: 'Assistance', revision: 1 })
    .expect(204);
  const change = (action: string, revision: number) =>
    http
      .post(path + '/' + msg.id)
      .set(doctor.headers)
      .send({ action, revision, body: 'Example reply' });
  await change('read', 1).expect(204);
  assert.equal(
    (await http.get(path).set(doctor.headers)).body.items.find(
      (i: { id: string }) => i.id === msg.id,
    ).unread,
    false,
  );
  assert.deepEqual(
    (await Promise.all([change('reply', 1), change('reply', 1)])).map((r) => r.status).sort(),
    [204, 409],
  );
  await change('resolve', 2).expect(204);
  await change('reply', 3).expect(409);
  await change('reopen', 3).expect(204);
  await http
    .post(path + '/' + file.id)
    .set(doctor.headers)
    .send({ action: 'review', revision: 1, body: 'Reviewed' })
    .expect(204);
  await assert.rejects(db.undoLastMigration(), /Cannot remove continuity history/);
});
test('[CNT-002] delegated tasks, clinical review, referral replies and medication decisions', async (t) => {
  const { http, owner, doctor, peer, open, visit, db } = await setup(t);
  const due = '2099-01-05';
  const task = open('task', { assigned: peer.id, due });
  await http.post(path).set(doctor.headers).send(task).expect(204);
  await http
    .get(path + '/' + task.id)
    .set(owner.headers)
    .expect(404);
  await http
    .post(path + '/' + task.id)
    .set(peer.headers)
    .send({ action: 'complete', revision: 1 })
    .expect(204);
  for (const kind of ['investigation', 'referral']) {
    const item = open(kind, { due });
    await http.post(path).set(doctor.headers).send(item).expect(204);
    let revision = 1;
    const url = path + '/' + item.id;
    const step = (action: string) =>
      http.post(url).set(doctor.headers).send({ action, revision, body: 'Lab evidence' });
    await step('review').expect(409);
    if (kind === 'referral') {
      await http.get(url).set(owner.headers).expect(404);
      await step('sent').expect(204);
      revision++;
    }
    await step(kind === 'referral' ? 'response' : 'result').expect(204);
    revision++;
    const read = () => http.get(url).set(owner.headers).expect(200);
    assert.equal((await read()).body.length, revision - 1);
    await step('review').expect(204);
    assert.equal((await read()).body.length, revision + 1);
  }
  await db.query(
    "INSERT INTO medical_records(clinic,patient_id,account_id) VALUES('north',$1,$1) ON CONFLICT DO NOTHING",
    [owner.id],
  );
  const med = randomUUID();
  const record = (status: string, rev: number) =>
    db.query(
      `INSERT INTO medical_record_revisions(clinic,patient_id,entry_id,revision,author_id,appointment_id,kind,detail)
 VALUES('north',$1,$2,$3,$4,$5,'medication',$6)`,
      [
        owner.id,
        med,
        rev,
        doctor.id,
        visit.id,
        JSON.stringify({
          status,
          verification: 'confirmed',
          label: 'Test medicine',
          detail: 'Lab',
        }),
      ],
    );
  await record('active', 1);
  const renewal = open('renewal', { medicine: med, medicineRevision: 1 });
  await http.post(path).set(owner.headers).send(renewal).expect(204);
  await http
    .post(path)
    .set(owner.headers)
    .send({ ...renewal, id: randomUUID() })
    .expect(409);
  await record('stopped', 2);
  const decide = (action: string) =>
    http
      .post(path + '/' + renewal.id)
      .set(doctor.headers)
      .send({ action, revision: 1, body: 'Review' });
  await decide('approve').expect(409);
  await decide('decline').expect(204);
});
