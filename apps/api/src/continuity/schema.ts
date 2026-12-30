import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Continuity1780000000030 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
 CREATE TABLE care_items (
 id uuid PRIMARY KEY, clinic text NOT NULL, visit uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('message','reception','task','document','investigation','referral','renewal')),
 title text NOT NULL, state text NOT NULL, revision int NOT NULL CHECK(revision>0),
 due date, assigned uuid, medicine uuid, medicine_revision int,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(clinic,visit) REFERENCES appointments(clinic,id),
 FOREIGN KEY(clinic,assigned) REFERENCES members(clinic,id),
 CHECK ((kind='task')=(assigned IS NOT NULL) AND (kind='renewal')=(medicine IS NOT NULL)),
 UNIQUE(clinic,id)
 );
 CREATE UNIQUE INDEX pending_renewal ON care_items(clinic,medicine) WHERE kind='renewal' AND state='requested';
 CREATE INDEX care_visit ON care_items(clinic,visit,updated_at);
 CREATE TABLE care_entries (
 clinic text NOT NULL, item uuid NOT NULL, revision integer NOT NULL, author uuid NOT NULL,
 action text NOT NULL, body text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(item,revision), FOREIGN KEY(clinic,item) REFERENCES care_items(clinic,id),
 FOREIGN KEY(clinic,author) REFERENCES members(clinic,id)
 );
 CREATE TABLE care_seen (
 clinic text NOT NULL, item uuid NOT NULL, reader uuid NOT NULL, revision integer NOT NULL,
 PRIMARY KEY(item,reader), FOREIGN KEY(clinic,item) REFERENCES care_items(clinic,id),
 FOREIGN KEY(clinic,reader) REFERENCES members(clinic,id)
 );
 CREATE TABLE service_edits (
 clinic text NOT NULL, service text NOT NULL, revision integer NOT NULL, actor uuid NOT NULL,
 name text NOT NULL, cents int NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(clinic,service,revision), FOREIGN KEY(clinic,actor) REFERENCES members(clinic,id)
 );
 CREATE TABLE refund_orders (
 clinic text NOT NULL, visit uuid PRIMARY KEY, requested_by uuid NOT NULL,
 request_id uuid NOT NULL UNIQUE, state text NOT NULL CHECK(state IN ('queued','pending','exception','succeeded')),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(), check_after timestamptz,
 provider_id text UNIQUE, FOREIGN KEY(clinic,visit) REFERENCES appointments(clinic,id),
 FOREIGN KEY(clinic,requested_by) REFERENCES members(clinic,id)
 );
 ALTER TABLE invoices DROP CONSTRAINT checkout_state,
 ADD CONSTRAINT checkout_state CHECK (
 (stripe_attempt IS NULL AND stripe_session IS NULL AND stripe_payment IS NULL)
 OR (stripe_attempt IS NOT NULL AND
 ((status='pending' AND stripe_payment IS NULL AND channel IS NULL)
 OR (status IN ('paid','refunded') AND channel IS NOT DISTINCT FROM 'card'
 AND stripe_session IS NOT NULL AND stripe_payment IS NOT NULL))));
 `);
  }
  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN
 IF EXISTS(SELECT FROM care_items) OR EXISTS(SELECT FROM refund_orders) OR EXISTS(SELECT FROM service_edits)
 THEN RAISE EXCEPTION 'Cannot remove continuity history'; END IF; END $$;
 DROP TABLE care_entries, care_seen, care_items, service_edits, refund_orders;
 ALTER TABLE invoices DROP CONSTRAINT checkout_state,
 ADD CONSTRAINT checkout_state CHECK (
 (stripe_attempt IS NULL AND stripe_session IS NULL AND stripe_payment IS NULL)
 OR (stripe_attempt IS NOT NULL AND
 ((status='pending' AND stripe_payment IS NULL AND channel IS NULL)
 OR (status='paid' AND channel IS NOT DISTINCT FROM 'card'
 AND stripe_session IS NOT NULL AND stripe_payment IS NOT NULL))));`);
  }
}
