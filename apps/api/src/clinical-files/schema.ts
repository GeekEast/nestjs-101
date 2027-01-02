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

// The worker can take one due claim or finish a fenced attempt. It cannot query
// other documents, select clinical data, release a file or supply an audit actor.
export class FileMaintenance1780000000035 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
 CREATE FUNCTION public.claim_visit_file()
 RETURNS TABLE(id uuid, content bytea, attempts int, format text)
 LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $body$
 WITH due AS (
   SELECT f.id FROM public.clinical_files f WHERE f.content IS NOT NULL AND f.expires<=now()
   ORDER BY f.expires LIMIT 50 FOR UPDATE SKIP LOCKED
 ), removed AS (
   UPDATE public.clinical_files f SET state='expired',content=NULL,revision=revision+1
   FROM due WHERE f.id=due.id RETURNING f.clinic,f.id
 ) INSERT INTO public.audit(clinic,actor_id,action,target)
   SELECT clinic,'00000000-0000-0000-0000-000000000000','file.expired',id FROM removed;

 WITH next AS (
   SELECT f.id FROM public.clinical_files f
   WHERE f.state='quarantined' AND f.retry_at<=now() AND f.expires>now()
   ORDER BY f.submitted LIMIT 1 FOR UPDATE SKIP LOCKED
 )
 UPDATE public.clinical_files f SET attempts=f.attempts+1,retry_at=clock_timestamp()+interval '30 seconds'
 FROM next WHERE f.id=next.id RETURNING f.id,f.content,f.attempts,f.format;
 $body$;
 REVOKE ALL ON FUNCTION public.claim_visit_file() FROM PUBLIC;

 CREATE FUNCTION public.complete_visit_file(uuid, int, text) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $body$
 WITH decided AS (
   UPDATE public.clinical_files SET
     state=CASE WHEN $3='clean' THEN 'review' WHEN $3='offline' AND attempts<3 THEN 'quarantined' ELSE 'rejected' END,
     revision=revision+CASE WHEN $3='offline' AND attempts<3 THEN 0 ELSE 1 END,
     expires=CASE WHEN $3='clean' THEN clock_timestamp()+interval '24 hours' ELSE expires END,
     content=CASE WHEN $3='clean' OR ($3='offline' AND attempts<3) THEN content ELSE NULL END
   WHERE id=$1 AND attempts=$2 AND attempts>0 AND state='quarantined' AND expires>clock_timestamp()
     AND $3 IN ('clean','offline','invalid','blocked')
   RETURNING clinic,id,state
 ) INSERT INTO public.audit(clinic,actor_id,action,target,reason)
 SELECT clinic,'00000000-0000-0000-0000-000000000000',
   CASE state WHEN 'review' THEN 'file.clean' WHEN 'quarantined' THEN 'file.retry' ELSE 'file.rejected' END,
   id, NULLIF($3,'clean') FROM decided;
 $body$;
 REVOKE ALL ON FUNCTION public.complete_visit_file(uuid, int, text) FROM PUBLIC;`);
  }
  async down(q: QueryRunner) {
    await q.query(
      'DROP FUNCTION public.complete_visit_file(uuid, int, text), public.claim_visit_file()',
    );
  }
}
