import type { MigrationInterface, QueryRunner } from 'typeorm';

// Opt in only on the synthetic authorization database. The ordinary migration
// list and the relay's ACK columns are untouched.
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
  }
  async down(q: QueryRunner) {
    await q.query(`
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
