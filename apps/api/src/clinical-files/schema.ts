import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ClinicalFiles1780000000034 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`CREATE TABLE clinical_files(
 id uuid PRIMARY KEY, clinic text NOT NULL,visit uuid NOT NULL,uploader uuid NOT NULL,
 format text NOT NULL CHECK(format IN ('pdf','png','jpg')),
 bytes int NOT NULL CHECK(bytes BETWEEN 1 AND 786432),
 content bytea, state text NOT NULL DEFAULT 'quarantined' CHECK(state IN ('quarantined','review','shared','rejected','withdrawn','expired')),
 revision int NOT NULL DEFAULT 1, submitted timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '15 minutes',
 shared_at timestamptz, attempts int NOT NULL DEFAULT 0,
 retry_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(clinic,visit) REFERENCES appointments(clinic,id),
 FOREIGN KEY(clinic,uploader) REFERENCES members(clinic,id),
 CHECK((content IS NOT NULL)=(state IN ('quarantined','review','shared'))),
 CHECK(content IS NULL OR octet_length(content)=bytes),
 CHECK(state<>'shared' OR shared_at IS NOT NULL)
 );
 CREATE INDEX file_visit ON clinical_files(clinic,visit,submitted DESC);
 CREATE INDEX file_scan ON clinical_files(retry_at) WHERE state='quarantined';
 CREATE INDEX file_expiry ON clinical_files(expires) WHERE content IS NOT NULL;
 CREATE INDEX file_review ON audit(clinic,target,actor_id) WHERE action='file.downloaded';`);
  }
  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN IF EXISTS(SELECT FROM clinical_files) THEN RAISE EXCEPTION 'Keep document history';END IF; END $$;
 DROP INDEX file_review;DROP TABLE clinical_files;`);
  }
}
