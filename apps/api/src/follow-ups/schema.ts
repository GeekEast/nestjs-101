import type { MigrationInterface, QueryRunner } from 'typeorm';

export class FollowUps1780000000029 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
 CREATE TABLE follow_ups (
 source uuid PRIMARY KEY, clinic text NOT NULL, service_id text NOT NULL,
 first_day date NOT NULL, last_day date NOT NULL CHECK(last_day>=first_day),
 any_doctor boolean NOT NULL, modes text[] NOT NULL CHECK(cardinality(modes)>0 AND modes <@ ARRAY['video','in_person']),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','booked','completed','declined','withdrawn')),
 booking uuid UNIQUE, revision integer NOT NULL DEFAULT 1,
 help boolean NOT NULL DEFAULT false, review boolean NOT NULL DEFAULT false, callback date,
 CHECK((booking IS NOT NULL)=(state IN ('booked','completed')) AND booking IS DISTINCT FROM source),
 FOREIGN KEY(clinic,source) REFERENCES appointments(clinic,id),
 FOREIGN KEY(clinic,booking) REFERENCES appointments(clinic,id),
 FOREIGN KEY(clinic,service_id) REFERENCES healthcare_services(clinic,id)
 );
 CREATE INDEX follow_up_due ON follow_ups(first_day,source) WHERE state='open';
 CREATE TABLE follow_up_events(
 source uuid NOT NULL REFERENCES follow_ups(source), revision integer NOT NULL,
 action text NOT NULL, happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor uuid NOT NULL REFERENCES members(id), reason text, callback date, booking uuid REFERENCES appointments(id),
 outside_window boolean NOT NULL DEFAULT false,
 PRIMARY KEY(source,revision)
 );
 ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check,
 ADD CONSTRAINT notifications_kind_check CHECK(kind IN ('booked','rescheduled','cancelled','day','soon','recall'));
 `);
  }
  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM follow_ups) THEN
 RAISE EXCEPTION 'Cannot remove follow-up plans after use';
 END IF;
 END $$;
 ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check,
 ADD CONSTRAINT notifications_kind_check CHECK(kind IN ('booked','rescheduled','cancelled','day','soon'));
 DROP TABLE follow_up_events,follow_ups`);
  }
}
