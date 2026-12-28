import type { MigrationInterface, QueryRunner } from 'typeorm';

export class MedicalRecords1780000000020 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
   CREATE TABLE medical_records (
     clinic text NOT NULL,
     patient_id uuid NOT NULL,
     account_id uuid NOT NULL REFERENCES members(id),
     sharing boolean NOT NULL DEFAULT false,
     sharing_revision integer NOT NULL DEFAULT 0,
     allergy_revision integer NOT NULL DEFAULT 0,
     allergy_status text NOT NULL DEFAULT 'unknown' CHECK(allergy_status IN ('unknown','none-known','recorded')),
     PRIMARY KEY (clinic,patient_id),
     FOREIGN KEY (clinic,patient_id) REFERENCES members(clinic,id),
     UNIQUE(account_id,clinic)
   );
   INSERT INTO medical_records(clinic,patient_id,account_id)
     SELECT clinic,id,id FROM members WHERE role='patient' AND clinic IN ('north','south');
   CREATE TABLE medical_record_revisions (
     clinic text NOT NULL,patient_id uuid NOT NULL,entry_id uuid NOT NULL,
     revision integer NOT NULL CHECK (revision>0),
     author_id uuid NOT NULL,appointment_id uuid NOT NULL,
     recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     kind text NOT NULL CHECK(kind IN ('allergy','condition','medication','review')),
     detail jsonb NOT NULL,
     PRIMARY KEY (clinic,patient_id,entry_id,revision),
     FOREIGN KEY (clinic,patient_id) REFERENCES medical_records(clinic,patient_id),
     FOREIGN KEY (clinic,author_id) REFERENCES members(clinic,id),
     FOREIGN KEY (clinic,appointment_id) REFERENCES appointments(clinic,id)
   );
   CREATE INDEX record_timeline ON medical_record_revisions(clinic,patient_id,recorded_at DESC);
  `);
  }
  async down(q: QueryRunner) {
    await q.query('DROP TABLE medical_record_revisions, medical_records');
  }
}
