import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import request from 'supertest';
import { setTimeout as delay } from 'node:timers/promises';
import {
  AuthorizationProjection,
  claimsFor,
  startAuthorizationWorker,
  type Actor,
  type Appointment,
  type PermissionCheck,
} from '@careflow/api';
import { clinic, startConsultation } from './clinic';
import { api } from './support';
import { startLab, member, ref, tuple } from './spicedb';

test(
  '[IAM-013 IAM-018] committed changes converge through Temporal without authorizing from stale relationships',
  { timeout: 150000 },
  async (t) => {
    const c = await clinic(t, 'care', 'authorization-lab');
    const { db, http, staff } = c;
    const lab = await startLab(t, true);
    let graph = lab.graph;
    const enforced = await api(c.config, graph);
    c.cleanups.push(() => enforced.close());
    const live = request(enforced.getHttpServer());
    const enter = async (handle: 'desk' | 'admin') => {
      const portal = { 'x-careflow-portal': 'support' };
      const res = await live
        .post('/auth/session')
        .set(portal)
        .send({ handle, password: c.config.passwords[handle] })
        .expect(201);
      return { ...portal, Cookie: res.headers['set-cookie'][0].split(';')[0] as string };
    };
    const desk = await enter('desk');
    const admin = await enter('admin');
    const activity = () => live.get('/support/activity').set(desk);
    await activity().expect(403);
    let sync = new AuthorizationProjection(db, graph);
    let worker: Awaited<ReturnType<typeof startAuthorizationWorker>> | undefined;
    c.cleanups.push(async () => {
      await worker?.stop();
    });
    const stop = async () => {
      await worker?.stop();
      worker = undefined;
    };
    const pending = async () =>
      Number((await db.query('SELECT count(*) AS n FROM authorization_outbox'))[0].n);
    async function caughtUp() {
      for (let i = 0; i < 120; i++) {
        if (await sync.current()) return;
        await delay(200);
      }
      assert.fail('Projection failed to catch up');
    }
    const north = await c.register();
    async function login(site: string) {
      const { body } = await http
        .post('/auth/token')
        .set('x-clinic', site)
        .send({ handle: north.handle, password: north.password })
        .expect(201);
      return {
        id: body.actor.id as string,
        headers: { Authorization: 'Bearer ' + body.token, 'x-clinic': site },
      };
    }
    const patient = await login('north');
    const doctor = await staff('doctor');
    const original = await startConsultation(c, doctor, patient, '2099-03-01T01:00:00Z');
    await http
      .post('/medical-record/entries')
      .set(doctor.headers)
      .send({
        appointmentId: original.id,
        entryId: randomUUID(),
        kind: 'condition',
        label: 'Synthetic fact',
        detail: 'Example',
        status: 'active',
        verification: 'confirmed',
        source: 'patient',
        expectedRevision: 0,
      })
      .expect(201);
    await original.complete();
    await http
      .post('/medical-record/join')
      .set(patient.headers)
      .send({ clinic: 'south' })
      .expect(201);
    const south = await login('south');
    const assigned = await staff('doctor', 'south');
    const second = await startConsultation(c, assigned, south, '2099-03-02T01:00:00Z');
    const [visit]: Appointment[] = await db.query('SELECT * FROM appointments WHERE id=$1', [
      second.id,
    ]);
    const clinician: Actor = {
      clinic: 'south',
      role: 'practitioner',
      id: assigned.id,
      claims: claimsFor('practitioner'),
    };
    const shared: PermissionCheck = {
      permission: 'record.read_shared',
      visit,
      account: north.id,
      source: {
        clinic: 'north',
        account: north.id,
        sharing: true,
        patientId: north.id,
      },
    };
    const share = (enabled: boolean, expectedRevision: number) =>
      http
        .post('/medical-record/sharing')
        .set(patient.headers)
        .send({ clinic: 'south', enabled, expectedRevision })
        .expect(201);
    const read = async () =>
      (
        await http
          .get('/medical-record')
          .query({ appointmentId: second.id })
          .set(assigned.headers)
          .expect(200)
      ).body.shared;
    const invoice: PermissionCheck = { permission: 'invoice.refund', clinic: 'north' };
    const manager: Actor = {
      id: (await staff('admin')).id,
      role: 'admin',
      clinic: 'north',
      claims: claimsFor('admin'),
    };
    const queue = lab.temporal();
    const untouched = async () => db.query('SELECT event_id,sent_at FROM outbox ORDER BY seq');
    const before = await untouched();
    assert.ok(before.length > 0);
    await share(true, 0);
    assert.equal((await read()).length, 1);
    const overview = () =>
      live.get('/medical-record').query({ appointmentId: second.id }).set(assigned.headers);
    assert.deepEqual((await overview().expect(200)).body.shared, []);
    assert.equal(await sync.current(), false);
    let attempts = 0;
    const interrupted = new AuthorizationProjection(db, {
      generation: () => graph.generation(),
      async replace(base, rows) {
        const next = await graph.replace(base, rows);
        if (++attempts === 1) throw new Error('Simulated loss after SpiceDB commit');
        return next;
      },
    });
    worker = await startAuthorizationWorker(queue, interrupted);
    const runId = worker.runId;
    await caughtUp();
    assert.equal(attempts, 2);
    assert.equal(await graph.check(clinician, shared), true);
    assert.equal(await graph.check(manager, invoice), true);
    await live.get('/support/staff').set(admin).expect(200);
    await live.get('/support/staff').set(desk).expect(403);
    await activity().expect(200);
    await activity().set('x-clinic', 'south').expect(403);
    assert.equal((await overview().expect(200)).body.shared.length, 1);
    assert.deepEqual(await untouched(), before);
    await stop();
    t.diagnostic('A real Temporal retry closed the graph-write / SQL-ack gap');

    // Delay delivery of a real positive result until the staff role has changed.
    const decide = graph.check.bind(graph);
    const demotion = t.mock.method(
      graph,
      'check',
      async (actor: Actor, check: PermissionCheck) => {
        const granted = await decide(actor, check);
        assert.equal(granted, true);
        await db.query("UPDATE members SET role='receptionist' WHERE id=$1", [manager.id]);
        return granted;
      },
    );
    const resolve = () =>
      live.post('/support/invoices/' + randomUUID() + '/resolve').set(admin);
    await resolve().expect(401);
    assert.equal(demotion.mock.callCount(), 1);
    demotion.mock.restore();
    await resolve().expect(401);
    await db.query("UPDATE members SET role='admin' WHERE id=$1", [manager.id]);
    await sync.sync();
    await resolve().expect(401);
    await live
      .get('/support/staff')
      .set(await enter('admin'))
      .expect(200);
    t.diagnostic('A manager demoted during CheckPermission cannot resolve a review');

    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.query("UPDATE members SET role='receptionist' WHERE id=$1", [manager.id]);
        throw new Error('rollback');
      }),
      /rollback/,
    );
    assert.equal(await pending(), 0);

    // Capture an old grant as if a timed-out request were still in flight.
    let delayed!: () => Promise<string>;
    await sync.requestRebuild();
    const stalled = new AuthorizationProjection(db, {
      generation: () => graph.generation(),
      async replace(base, rows) {
        delayed = () => graph.replace(base, rows);
        throw new Error('Simulated timeout');
      },
    });
    await assert.rejects(stalled.sync(), /Simulated timeout/);
    const withdrawal = t.mock.method(
      graph,
      'check',
      async (actor: Actor, check: PermissionCheck) => {
        const granted = await decide(actor, check);
        assert.equal(granted, true);
        // The authorization call must not hold any SQL locks needed for withdrawal.
        await share(false, 1);
        return granted;
      },
    );
    assert.deepEqual((await overview().expect(200)).body.shared, []);
    assert.equal(withdrawal.mock.callCount(), 1);
    withdrawal.mock.restore();
    assert.deepEqual(await read(), []);
    assert.equal(await graph.check(clinician, shared), true);
    await share(true, 2);
    const regrant = t.mock.method(
      graph,
      'check',
      async (actor: Actor, check: PermissionCheck) => {
        const granted = await decide(actor, check);
        await share(false, 3);
        await share(true, 4);
        return granted;
      },
    );
    assert.deepEqual((await overview().expect(200)).body.shared, []);
    assert.equal(regrant.mock.callCount(), 1);
    regrant.mock.restore();
    await share(false, 5);
    t.diagnostic(
      'A new consent revision cannot reuse a pending decision from before withdrawal',
    );
    assert.equal(await sync.current(), false);
    lab.stop();
    await assert.rejects(sync.sync());
    assert.ok((await pending()) > 0);
    assert.deepEqual(await read(), []);
    await activity().expect(503);
    assert.deepEqual((await overview().expect(200)).body.shared, []);
    await share(true, 6);
    await overview().expect(503);
    await share(false, 7);
    await live.get('/medical-record').set(patient.headers).expect(200);
    t.diagnostic('Unavailable graph blocks protected reads and leaves local care available');
    graph = await lab.restart();
    sync = new AuthorizationProjection(db, graph);
    worker = await startAuthorizationWorker(queue, sync);
    assert.equal(worker.runId, runId);
    await caughtUp();
    // Docker may allocate another loopback port on restart.
    const restored = await api(c.config, graph);
    c.cleanups.push(() => restored.close());
    await request(restored.getHttpServer()).get('/support/activity').set(desk).expect(200);
    assert.equal(await graph.check(clinician, shared), false);
    await assert.rejects(delayed(), /relationships\/write returned HTTP/);
    assert.equal(await graph.check(clinician, shared), false);
    await stop();
    t.diagnostic(
      'API revoked immediately. Restart resumed the workflow and rejected the stale grant',
    );

    // An earlier transaction commits after the refresh of a later transaction.
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query("UPDATE members SET role='receptionist' WHERE id=$1", [manager.id]);
      await sync.requestRebuild();
      await sync.sync();
      assert.equal(await graph.check(manager, invoice), true);
      await runner.commitTransaction();
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
    assert.equal(await pending(), 1);
    await sync.sync();
    assert.equal(await graph.check(manager, invoice), false);
    assert.equal(await sync.current(), true);
    t.diagnostic('Rollback left no work. A late role revocation survived another batch ACK');

    const fake = tuple(ref('organization', 'north'), 'manager', member(manager));
    await graph.update('TOUCH', fake);
    const edge = tuple(ref('encounter', 'south_' + second.id), 'assigned', member(clinician));
    await graph.update('DELETE', edge);
    const treat: PermissionCheck = { permission: 'record.treat', visit };
    assert.equal(await graph.check(manager, invoice), true);
    assert.equal(await graph.check(clinician, treat), false);
    await sync.requestRebuild();
    await sync.sync();
    assert.equal(await graph.check(manager, invoice), false);
    assert.equal(await graph.check(clinician, treat), true);
    // Simulate empty relationship storage after schema restoration.
    await graph.replace(await graph.generation(), []);
    assert.equal(await sync.current(), false);
    worker = await startAuthorizationWorker(queue, sync);
    await caughtUp();
    assert.equal(await graph.check(clinician, treat), true);
    assert.equal(await graph.check(clinician, shared), false);
    assert.equal(await graph.check(manager, invoice), false);
    await second.complete();
    await caughtUp();
    assert.equal(await graph.check(clinician, treat), false);
    assert.equal(await graph.check(clinician, { permission: 'chart.read', visit }), true);
    assert.equal(await pending(), 0);
    await stop();
    t.diagnostic(
      'Rebuild removed an extra role, restored an assignment and recovered an empty graph',
    );
  },
);
