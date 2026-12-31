import { CheckoutService, SandboxGateway, reconcileRefunds } from '@careflow/api';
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
test('[OPS-001 BIL-006] clinic-scoped pricing and independent settlement recovery', async (t) => {
  const { app, http, db, owner, support, visit } = await setup(t);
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
  const request = async (retry: boolean) =>
    http
      .post(url + '/refund/' + visit.id)
      .set(admin)
      .send({ retry });
  assert.equal((await request(false)).status, 503);
  // Only this isolated Nest instance sees a synthetic provider. Drive scans by
  // hand so no network, credentials, timer or other test can complete the order.
  const gateway = app.get(SandboxGateway);
  Object.defineProperties(gateway, {
    enabled: { value: true },
    polling: { value: true },
    orchestrated: { value: true },
  });
  t.mock.method(
    gateway,
    'checkout',
    async ({ attempt, cents, session }: Parameters<SandboxGateway['checkout']>[0]) => ({
      id: 'cs_test_' + attempt,
      object: 'checkout.session',
      livemode: false,
      mode: 'payment',
      currency: 'aud',
      amount_total: cents,
      client_reference_id: attempt,
      ...(session
        ? { status: 'complete', payment_status: 'paid', payment_intent: 'pi_fixture' }
        : { status: 'open', url: 'https://checkout.stripe.com/c/pay/fixture' }),
    }),
  );
  await http
    .post('/invoices/' + visit.id + '/checkout')
    .set(owner.headers)
    .expect(200);
  await app.get(CheckoutService).reconcileDue();
  assert.equal((await board()).report.collected, report.outstanding);
  assert.equal((await request(false)).status, 409);
  const supportInvoice = '/support/invoices/' + visit.id;
  await http
    .post(supportInvoice + '/review')
    .set(desk)
    .send({ reason: 'Refund requested' })
    .expect(204);
  assert.equal((await board()).reviews[0].state, 'review');
  await http
    .post(url + '/refund/' + visit.id)
    .set(desk)
    .send({ retry: false })
    .expect(403);
  const race = async (retry: boolean) => {
    const responses = await Promise.all([request(retry), request(retry)]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [204, 409]);
    assert.equal((await board()).reviews[0].state, 'queued');
  };
  await race(false);
  await http
    .post(supportInvoice + '/resolve')
    .set(admin)
    .expect(409);
  const keys: string[] = [];
  await reconcileRefunds(db, {
    async refund(o) {
      keys.push(o.request);
      throw Error('response lost');
    },
  });
  // Replaying checkout scans must neither settle the refund nor change its retry eligibility.
  await app.get(CheckoutService).reconcileDue();
  assert.equal((await board()).report.collected, report.outstanding);
  assert.equal((await board()).reviews[0].state, 'exception');
  assert.equal((await board()).report.refunded, 0);
  await http
    .post(url + '/refund/' + visit.id)
    .set(desk)
    .send({ retry: true })
    .expect(403);
  assert.equal((await request(false)).status, 409);
  await race(true);
  const recover = () =>
    reconcileRefunds(db, {
      async refund(o) {
        keys.push(o.request);
        return { id: 're_example', state: 'succeeded' };
      },
    });
  // A stalled worker loses its lease. Its late response cannot overwrite the
  // replacement worker's receipt. Only the lease clock is advanced in SQL.
  const expire = () =>
    db.query('UPDATE refund_orders SET check_after=now() WHERE visit=$1', [visit.id]);
  await reconcileRefunds(db, {
    async refund(o) {
      keys.push(o.request);
      await recover();
      await expire();
      await reconcileRefunds(db, {
        async refund(replacement) {
          keys.push(replacement.request);
          return { id: 're_example', state: 'pending' };
        },
      });
      throw Error('late provider response');
    },
  });
  assert.equal((await board()).reviews[0].state, 'pending');
  assert.equal((await request(true)).status, 409);
  await expire();
  await Promise.all([recover(), recover()]);
  assert.equal(keys.length, 4);
  assert.equal(new Set(keys).size, 1);
  assert.equal((await request(true)).status, 409);
  const after = await board();
  assert.equal(after.report.refunded, report.outstanding);
  assert.equal(after.report.collected, 0);
  assert.equal(after.reviews.length, 0);
  assert.deepEqual(
    (
      await db.query(
        "SELECT action FROM audit WHERE target=$1 AND action LIKE 'refund.%' ORDER BY seq",
        [visit.id],
      )
    ).map((row: { action: string }) => row.action),
    [
      'refund.requested',
      'refund.exception',
      'refund.retry',
      'refund.pending',
      'refund.succeeded',
    ],
  );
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
  const history = (params: object) =>
    http
      .get(path + '/' + msg.id)
      .query(params)
      .set(doctor.headers);
  const revisions = (entries: { revision: number }[]) => entries.map((e) => e.revision);
  assert.deepEqual(revisions((await history({ limit: 2 }).expect(200)).body), [3, 4]);
  assert.deepEqual(
    revisions((await history({ limit: 2, before: 3 }).expect(200)).body),
    [1, 2],
  );
  for (const bad of [{ before: 0 }, { before: 'x' }, { limit: 51 }, { limit: 1.1 }])
    await history(bad).expect(400);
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
test('[CNT-001] bounded search, exact counts and cursors at clinic scale', async (t) => {
  const { http, db, owner, doctor, visit, peer, open, support, patient } = await setup(t);
  const route = path + '/board/search';
  const search = (headers: Record<string, string>, body: object) =>
    http.post(route).set(headers).send(body);
  const report = open('document', { title: 'Review 100%_', body: 'é'.repeat(8000) });
  await http
    .post(path)
    .set(owner.headers)
    .send({ ...report, body: 'é'.repeat(8000) + 'a' })
    .expect(400);
  await http.post(path).set(owner.headers).send(report).expect(204);
  const task = open('task', { assigned: peer.id, due: '2010-01-01' });
  await http.post(path).set(doctor.headers).send(task).expect(204);
  const reception = open('reception');
  await http.post(path).set(owner.headers).send(reception).expect(204);
  for (const invalid of [
    { limit: 51 },
    { limit: 0 },
    { after: 'AAAA' },
    { visitAfter: 'x' },
    { kind: 'unknown' },
    { status: 'draft' },
    { search: 'a'.repeat(121) },
    { search: 'a\0b' },
    { selected: 'untrusted' },
  ])
    await search(owner.headers, invalid).expect(400);
  const only = (await search(peer.headers, { status: 'mine', selected: report.id }).expect(200))
    .body;
  assert.deepEqual(
    [only.unread, only.total, only.overdue, only.focused, only.items[0].id],
    [1, 1, 1, undefined, task.id],
  );
  assert.equal(only.items[0].canAssign, false);
  const treating = (
    await search(doctor.headers, { kind: 'task', selected: task.id }).expect(200)
  ).body;
  assert.equal(treating.focused.canAssign, true);
  const desk = await support('desk');
  const front = (
    await http
      .post('/support' + route)
      .set(desk)
      .send({ selected: report.id })
      .expect(200)
  ).body;
  assert.deepEqual(
    [front.total, front.unread, front.items[0].id, front.focused, front.visits],
    [1, 1, reception.id, undefined, []],
  );
  const empty = (
    await search((await patient('south')).headers, { selected: report.id }).expect(200)
  ).body;
  assert.deepEqual(
    [empty.items, empty.unread, empty.overdue, empty.total, empty.focused],
    [[], 0, 0, 0, undefined],
  );
  const matched = (
    await search(owner.headers, {
      search: '100%_ test dr mia',
      kind: 'document',
      selected: reception.id,
    }).expect(200)
  ).body;
  assert.deepEqual(
    [matched.total, matched.items[0].id, matched.focused.id, matched.overdue],
    [1, report.id, reception.id, 0],
  );
  let previous = 0;
  for (const n of [12, 500, 2000, 10000]) {
    await db.query(
      `INSERT INTO care_items(id,clinic,visit,kind,title,state,revision,updated_at)
 SELECT gen_random_uuid(),'north',$1,'message','Synthetic '||i, 'open',1,
 '2099-01-03'::timestamptz + (i%3)*interval '1 microsecond' FROM generate_series($2::int,$3::int) AS s(i)`,
      [visit.id, previous + 1, n],
    );
    previous = n;
    const started = performance.now();
    const page = await search(doctor.headers, { limit: 10, status: 'unread' }).expect(200);
    t.diagnostic(
      n +
        ' messages: ' +
        Math.round(performance.now() - started) +
        ' ms, ' +
        Buffer.byteLength(page.text) +
        ' bytes',
    );
    assert.equal(page.body.total, n + 1);
    assert.equal(page.body.items.length, 10);
    assert.ok(page.text.length < 12000);
    assert.ok(page.body.next);
    const second = (
      await search(doctor.headers, {
        limit: 10,
        status: 'unread',
        after: page.body.next,
      }).expect(200)
    ).body;
    const expected = await db.query(
      `SELECT id FROM care_items WHERE visit=$1 AND kind='message' ORDER BY updated_at DESC,id LIMIT 20`,
      [visit.id],
    );
    assert.deepEqual(
      [...page.body.items, ...second.items].slice(0, expected.length).map((i) => i.id),
      expected.map((i: { id: string }) => i.id),
    );
    if (n === 12) assert.equal(second.next, undefined);
  }
  const exact = (
    await search(owner.headers, {
      search: 'synthetic 9999',
      status: 'active',
      selected: task.id,
    }).expect(200)
  ).body;
  assert.deepEqual(
    [exact.total, exact.unread, exact.overdue, exact.focused],
    [1, 10000, 0, undefined],
  );
});
