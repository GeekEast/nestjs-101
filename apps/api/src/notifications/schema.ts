import type { MigrationInterface, QueryRunner } from 'typeorm';

export class Notifications1780000000021 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
 CREATE TABLE notification_outbox(
   seq bigserial PRIMARY KEY, event_id uuid UNIQUE NOT NULL REFERENCES facts(id),
   lease uuid, available_at timestamptz NOT NULL DEFAULT now(), accepted_at timestamptz
 );
 CREATE INDEX notification_pending ON notification_outbox(available_at,seq) WHERE accepted_at IS NULL;
 CREATE TABLE notification_preferences(
   clinic text NOT NULL, patient_id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
   reminders boolean NOT NULL, email boolean NOT NULL,
   PRIMARY KEY(clinic,patient_id), FOREIGN KEY(clinic,patient_id) REFERENCES members(clinic,id)
 );
 CREATE TABLE notifications(
   id uuid PRIMARY KEY, clinic text NOT NULL, patient_id uuid NOT NULL,
   appointment_id uuid NOT NULL, version integer NOT NULL,
   kind text NOT NULL CHECK(kind IN ('booked','cancelled','rescheduled','day','soon')),
   starts_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), read_at timestamptz,
   email text NOT NULL CHECK(email IN ('off','pending','sending','captured','uncertain','skipped')),
   UNIQUE(appointment_id,version,kind),
   FOREIGN KEY(clinic,appointment_id,version) REFERENCES facts(clinic,appointment_id,version),
   FOREIGN KEY(clinic,patient_id) REFERENCES members(clinic,id)
 );
 CREATE INDEX notification_feed ON notifications(clinic,patient_id,created_at DESC,id DESC);
 `);
  }
  async down(q: QueryRunner) {
    await q.query('DROP TABLE notifications,notification_preferences,notification_outbox');
  }
}
