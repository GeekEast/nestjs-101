import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  Authorization,
  AuthorizationProjection,
  createApi,
  databaseOptions,
  SpiceDB,
  type Actor,
} from '@careflow/api';
import { fixture } from './support';
import { clinic } from './clinic';

test('[IAM-018] the disposable graph cannot be injected into the hosted API', async () => {
  const graph = new SpiceDB('http://127.0.0.1:3001', 'synthetic');
  await assert.rejects(createApi(fixture('cloud'), {}, graph), /Local care lab required/);
  await assert.rejects(
    createApi({ ...fixture('care'), database: 'postgres://127.0.0.1/careflow' }, {}, graph),
    /disposable local/,
  );
});

test('[IAM-018] only a positive graph decision and a current local grant allow Support', async () => {
  const actor: Actor = {
    id: 'desk',
    clinic: 'north',
    role: 'receptionist',
    claims: ['schedule'],
  };
  const request = { permission: 'schedule.read', clinic: 'north' } as const;
  let calls = 0;
  const deny = new Authorization({
    check: async () => {
      calls++;
      return false;
    },
  });
  assert.equal(await deny.permits(actor, { ...request, clinic: 'south' }), false);
  assert.equal(await deny.permits(actor, { ...request, permission: 'invoice.refund' }), false);
  assert.equal(calls, 0);
  assert.equal(await deny.permits(actor, request), false);
  assert.equal(calls, 1);
  assert.equal(await new Authorization().permits(actor, request), true);
  const allow = new Authorization({ check: async () => true });
  assert.equal(await allow.permits(actor, request), true);
  assert.equal(await allow.permits(actor, { ...request, permission: 'invoice.refund' }), false);
  const offline = new Authorization({
    check: async () => {
      throw Error('private error');
    },
  });
  await assert.rejects(offline.permits(actor, request), {
    status: 503,
    message: 'Service Unavailable',
  });
});

test('[IAM-013] the permission outbox is opt-in and a failed graph write cannot acknowledge changes', async (t) => {
  assert.throws(() =>
    databaseOptions('postgres://db.example.invalid/lab_' + 'a'.repeat(32), 'authorization-lab'),
  );
  assert.throws(() => databaseOptions('postgres://127.0.0.1/careflow', 'authorization-lab'));
  const { db, staff } = await clinic(t, 'care', 'authorization-lab');
  const doctor = await staff('doctor');
  const events = async () =>
    db.query('SELECT change_id FROM authorization_outbox ORDER BY change_id');
  const before = await events();
  assert.ok(before.length > 0);
  const broken = new AuthorizationProjection(db, {
    generation: async () => null,
    replace: async () => {
      throw new Error('Offline');
    },
  });
  await assert.rejects(broken.sync(), /Offline/);
  assert.deepEqual(await events(), before);
  await db.transaction(async (tx) => {
    await tx.query("UPDATE members SET role='receptionist' WHERE id=$1", [doctor.id]);
    await tx.query("UPDATE members SET role='practitioner' WHERE id=$1", [doctor.id]);
  });
  assert.equal((await events()).length, before.length + 1);
  await db.undoLastMigration(); // File maintenance functions.
  await db.undoLastMigration(); // No visit file history.
  await db.undoLastMigration(); // No cancellation list history.
  await db.undoLastMigration(); // Derived message revision.
  await db.undoLastMigration(); // No clinical cover or safety reminders.
  await db.undoLastMigration(); // Empty continuity inbox.
  await db.undoLastMigration(); // Unused follow-up plans.
  await assert.rejects(db.undoLastMigration(), /Cannot remove staff access/);
});

test('[IAM-013] unused staff controls and the optional projection roll back independently', async (t) => {
  const { db } = await clinic(t, 'care', 'authorization-lab');
  await db.undoLastMigration(); // File maintenance functions.
  await db.undoLastMigration(); // No visit file history.
  await db.undoLastMigration(); // No cancellation list history.
  await db.undoLastMigration(); // Derived message revision.
  await db.undoLastMigration(); // No clinical cover or safety reminders.
  await db.undoLastMigration(); // Empty continuity inbox.
  await db.undoLastMigration(); // Unused follow-up plans.
  await db.undoLastMigration();
  await db.undoLastMigration();
  const [{ gone }] = await db.query(
    "SELECT to_regclass('authorization_outbox') IS NULL AS gone",
  );
  assert.equal(gone, true);
  await db.runMigrations();
  assert.equal((await db.query('SELECT change_id FROM authorization_outbox')).length, 1);
});

test('[IAM-014] demotion and restoration invalidate the old token without a projection', async (t) => {
  const { db, staff, http } = await clinic(t, 'care');
  const [{ absent }] = await db.query(
    "SELECT to_regclass('authorization_outbox') IS NULL AS absent",
  );
  assert.equal(absent, true);
  const manager = await staff('admin');
  await http.get('/audit').set(manager.headers).expect(200);
  await db.query("UPDATE members SET role='receptionist' WHERE id=$1", [manager.id]);
  await http.get('/audit').set(manager.headers).expect(401);
  await http
    .get('/audit')
    .set((await staff('admin')).headers)
    .expect(403);
  await db.query("UPDATE members SET role='admin' WHERE id=$1", [manager.id]);
  await http.get('/audit').set(manager.headers).expect(401);
  await http
    .get('/audit')
    .set((await staff('admin')).headers)
    .expect(200);
});

test('[IAM-018] Dev migration requires the intended database, login and verified TLS', () => {
  const url =
    'postgres://careflow_migrate@db.example.ap-southeast-2.rds.amazonaws.com:5432/careflow?sslmode=verify-full&sslrootcert=/trust/global-bundle.pem';
  assert.equal(
    databaseOptions(url, 'authorization-dev').migrations.length,
    databaseOptions(url).migrations.length + 1,
  );
  for (const other of [
    url.replace('_migrate', '_api'),
    url.replace('verify-full', 'require'),
    url.replace('ap-southeast-2', 'us-east-1'),
    url.replace('/careflow?', '/lab?'),
    url + '&sslmode=disable',
    url.replace('/trust/', '/tmp/'),
  ]) {
    assert.throws(() => databaseOptions(other, 'authorization-dev'), /verified TLS/);
  }
});
