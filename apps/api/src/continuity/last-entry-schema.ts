import type { MigrationInterface, QueryRunner } from 'typeorm';

// Coverage and reminder changes can advance the item without adding a message.
// Keep older writers correct during rollout. Entry history remains authoritative.
export class LastEntry1780000000032 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE care_items ADD COLUMN last_entry integer;
 CREATE FUNCTION remember_entry() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
 UPDATE care_items SET last_entry=NEW.revision
 WHERE id=NEW.item AND clinic=NEW.clinic AND (last_entry IS NULL OR last_entry<NEW.revision);
 RETURN NEW;
 END $$;
 CREATE TRIGGER remember_entry AFTER INSERT ON care_entries
 FOR EACH ROW EXECUTE FUNCTION remember_entry();
 UPDATE care_items i SET last_entry=e.latest
 FROM (SELECT item,max(revision) latest FROM care_entries GROUP BY item) e WHERE i.id=e.item`);
  }

  async down(q: QueryRunner) {
    await q.query(`DROP TRIGGER remember_entry ON care_entries;
 DROP FUNCTION remember_entry();
 ALTER TABLE care_items DROP COLUMN last_entry`);
  }
}
