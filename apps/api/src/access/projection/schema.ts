import type { MigrationInterface, QueryRunner } from 'typeorm';

// Opt in only on the synthetic lab or an explicitly provisioned Dev release.
export class AuthorizationLab1780000000027 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE authorization_outbox(
        change_id bigint PRIMARY KEY DEFAULT txid_current()
      );
      CREATE TABLE authorization_checkpoint(
        singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
        generation uuid
      );
      INSERT INTO authorization_checkpoint DEFAULT VALUES;

      CREATE FUNCTION queue_authorization_change() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        INSERT INTO authorization_outbox DEFAULT VALUES ON CONFLICT DO NOTHING;
        RETURN NULL;
      END $$;

      -- The existing appointment outbox is the publication boundary. Independent
      -- intents also cover writes that never emit an appointment fact.
      CREATE TRIGGER authorization_visit AFTER INSERT ON outbox
        FOR EACH ROW EXECUTE FUNCTION queue_authorization_change();
      CREATE TRIGGER authorization_member AFTER INSERT OR DELETE OR UPDATE OF role,clinic,id ON members
        FOR EACH ROW EXECUTE FUNCTION queue_authorization_change();
      CREATE TRIGGER authorization_record AFTER INSERT OR DELETE OR UPDATE OF clinic,patient_id,account_id,sharing ON medical_records
        FOR EACH ROW EXECUTE FUNCTION queue_authorization_change();

      -- One initial refresh includes any data that predates installation.
      INSERT INTO authorization_outbox DEFAULT VALUES;
    `);
    // Dev can install projection after the staff controls have already shipped.
    if (await q.hasColumn('members', 'access_state')) {
      await q.query(`CREATE TRIGGER authorization_access AFTER UPDATE OF access_state ON members
        FOR EACH ROW EXECUTE FUNCTION queue_authorization_change()`);
      if (
        new URL((q.connection.options as { url: string }).url).username === 'careflow_migrate'
      )
        await q.query('GRANT SELECT(access_state) ON members TO careflow_projection');
    }
    // Make grants visible at the same commit as the new triggers, including on old replicas.
    const url = (q.connection.options as { url: string }).url;
    if (new URL(url).username === 'careflow_migrate') {
      assertDevDatabase(url, 'migrate');
      await q.query(projectionGrants);
    }
  }
  async down(q: QueryRunner) {
    await q.query(`
      DROP TRIGGER IF EXISTS authorization_access ON members;
      DROP TRIGGER authorization_visit ON outbox;
      DROP TRIGGER authorization_member ON members;
      DROP TRIGGER authorization_record ON medical_records;
      DROP FUNCTION queue_authorization_change();
      DROP TABLE authorization_outbox,authorization_checkpoint;
    `);
  }
}

export function assertLabDatabase(url: string) {
  const db = new URL(url);
  if (db.hostname !== '127.0.0.1' || !/^\/lab_[a-f0-9]{32}$/.test(db.pathname) || db.search)
    throw new Error('A disposable local authorization database is required');
}

export function assertDevDatabase(
  url: string,
  role: 'api' | 'projection' | 'migrate' | 'files',
) {
  const db = new URL(url);
  if (
    db.protocol !== 'postgres:' ||
    db.username !== 'careflow_' + role ||
    !db.hostname.endsWith('.ap-southeast-2.rds.amazonaws.com') ||
    db.pathname !== '/careflow' ||
    db.port !== '5432' ||
    db.searchParams.get('sslmode') !== 'verify-full' ||
    db.searchParams.get('sslrootcert') !== '/trust/global-bundle.pem' ||
    [...db.searchParams].length !== 2
  )
    throw Error('Private Dev database and verified TLS required');
}

export const projectionGrants = `
  GRANT INSERT ON authorization_outbox TO careflow_api;
  GRANT SELECT(id,clinic,role) ON members TO careflow_projection;
  GRANT SELECT(id,clinic,"patientId","doctorId",status) ON appointments TO careflow_projection;
  GRANT SELECT(clinic,patient_id,account_id,sharing) ON medical_records TO careflow_projection;
  GRANT SELECT,DELETE ON authorization_outbox TO careflow_projection;
  GRANT SELECT,UPDATE(generation) ON authorization_checkpoint TO careflow_projection;
`;
