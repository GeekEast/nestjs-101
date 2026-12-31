import type { MigrationInterface, QueryRunner } from 'typeorm';

// Older reviews remain historical. Only an explicit new review starts receipt tracking.
export class ClinicalSafety1780000000031 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
ALTER TABLE care_items
 ADD COLUMN tracking text CHECK(tracking IN ('receipt','requested_discussion','acknowledged','discussion','contacted','closed')),
 ADD COLUMN next_check date,
 ADD COLUMN cover_to uuid,
 ADD COLUMN cover_revision integer,
 ADD COLUMN respond_by timestamptz,
 ADD COLUMN cover_until timestamptz,
 ADD COLUMN accepted boolean NOT NULL DEFAULT false,
 ADD FOREIGN KEY(clinic,cover_to) REFERENCES members(clinic,id),
 ADD CHECK (tracking IS NULL OR (kind IN ('investigation','referral') AND state='reviewed')),
 ADD CHECK ((cover_to IS NULL AND NOT accepted AND cover_revision IS NULL AND respond_by IS NULL AND cover_until IS NULL)
 OR (cover_to IS NOT NULL AND cover_revision IS NOT NULL AND respond_by IS NOT NULL AND cover_until IS NOT NULL AND respond_by<cover_until));
CREATE INDEX care_cover ON care_items(clinic,cover_to) WHERE cover_to IS NOT NULL;
CREATE INDEX care_deadlines ON care_items(clinic,COALESCE(next_check,due)) WHERE COALESCE(next_check,due) IS NOT NULL;
CREATE INDEX care_audit_item ON audit(clinic,target,seq DESC) WHERE action LIKE 'cover.%';
CREATE TABLE care_alerts(
  clinic text NOT NULL,item uuid NOT NULL,revision integer NOT NULL,kind text NOT NULL CHECK(kind IN ('due','escalated','unowned','expired')),
  raised_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(item,revision,kind), FOREIGN KEY(clinic,item) REFERENCES care_items(clinic,id)
);
CREATE TABLE care_alert_seen(
  clinic text NOT NULL,item uuid NOT NULL,revision integer NOT NULL,kind text NOT NULL,reader uuid NOT NULL,
  PRIMARY KEY(item,revision,kind,reader),FOREIGN KEY(item,revision,kind) REFERENCES care_alerts(item,revision,kind),
  FOREIGN KEY(clinic,item) REFERENCES care_items(clinic,id), FOREIGN KEY(clinic,reader) REFERENCES members(clinic,id)
);
CREATE VIEW care_responsibility AS
 WITH assigned AS (
 SELECT i.id,i.clinic,i.revision,i.kind,i.state,i.tracking,COALESCE(i.next_check,i.due) AS deadline,
 i.state NOT IN ('completed','cancelled','declined','approved','resolved','reviewed')
 OR COALESCE(i.tracking<>'closed',false) AS pending,
 a."doctorId" AS original,COALESCE(s.id,d.id) AS fallback,
 i.cover_to,i.cover_until,i.respond_by,i.accepted,
 c.id IS NOT NULL AND i.cover_until>statement_timestamp() AND
 (i.accepted OR i.respond_by>statement_timestamp()) AS valid
 FROM care_items i JOIN appointments a ON a.clinic=i.clinic AND a.id=i.visit
 LEFT JOIN members d ON d.clinic=i.clinic AND d.id=a."doctorId" AND d.access_state='active' AND d.role='practitioner'
 LEFT JOIN members s ON s.clinic=i.clinic AND s.id=i.assigned AND s.access_state='active' AND s.role='practitioner'
 LEFT JOIN members c ON c.clinic=i.clinic AND c.id=i.cover_to AND c.access_state='active' AND c.role='practitioner' AND c.access_revision=i.cover_revision
 WHERE a.status='completed' AND i.kind<>'reception'
 )
 SELECT *, CASE WHEN pending AND valid AND accepted THEN cover_to ELSE fallback END AS owner,
 CASE WHEN valid AND pending AND accepted THEN 'covered' WHEN valid AND pending THEN 'offered'
 WHEN pending AND cover_to IS NOT NULL THEN 'expired' ELSE 'primary' END AS route,
 COALESCE(deadline<(statement_timestamp() AT TIME ZONE 'Australia/Sydney')::date,false) AS late,
 COALESCE(deadline+1<(statement_timestamp() AT TIME ZONE 'Australia/Sydney')::date,false) AS escalated
 FROM assigned;
 CREATE VIEW care_signal AS SELECT r.*,CASE WHEN owner IS NULL THEN 'unowned'
 WHEN route='expired' THEN 'expired' WHEN escalated THEN 'escalated' WHEN late THEN 'due' END AS signal
 FROM care_responsibility r WHERE pending;
`);
  }
  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN
 IF EXISTS(SELECT FROM care_items WHERE cover_to IS NOT NULL OR tracking IS NOT NULL OR next_check IS NOT NULL)
 OR EXISTS(SELECT FROM care_alerts) OR EXISTS(SELECT FROM audit WHERE action LIKE 'cover.%')
 THEN RAISE EXCEPTION 'Cannot remove safety history'; END IF; END $$;
 DROP VIEW care_signal;
 DROP VIEW care_responsibility;
 DROP TABLE care_alert_seen,care_alerts;
 DROP INDEX care_cover,care_deadlines,care_audit_item;
 ALTER TABLE care_items DROP COLUMN tracking,DROP COLUMN next_check,DROP COLUMN cover_to,DROP COLUMN cover_revision,DROP COLUMN respond_by,DROP COLUMN cover_until,DROP COLUMN accepted;`);
  }
}
