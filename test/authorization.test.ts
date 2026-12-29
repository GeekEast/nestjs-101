import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthorizationProjection, databaseOptions } from '@careflow/api';
import { clinic } from './clinic';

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
  await db.undoLastMigration();
  const [{ gone }] = await db.query(
    "SELECT to_regclass('authorization_outbox') IS NULL AS gone",
  );
  assert.equal(gone, true);
  await db.runMigrations();
  assert.equal((await events()).length, 1);
});

test('[IAM-014] staff demotion invalidates an unexpired role token even without a projection', async (t) => {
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
});
