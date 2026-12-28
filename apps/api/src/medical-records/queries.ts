import type { EntityManager } from 'typeorm';
import { sampleClinicians } from '../db/sample-schedule';
import type { RecordChange, TimelineQuery } from './models';

export interface Scope {
  clinic: string;
  patient: string;
}

type Revision = Pick<
  RecordChange,
  'entryId' | 'revision' | 'appointmentId' | 'recordedAt' | 'author' | 'kind'
> & {
  handle: string;
  data: Pick<
    RecordChange,
    | 'label'
    | 'detail'
    | 'status'
    | 'severity'
    | 'verification'
    | 'source'
    | 'reason'
    | 'followUp'
    | 'mode'
  >;
};

function present({ handle, author, data, ...row }: Revision): RecordChange {
  return { ...row, author: sampleClinicians.get(handle)?.name ?? author, ...data };
}

const revisions = `SELECT r.entry_id AS "entryId",r.revision,r.appointment_id AS "appointmentId",r.recorded_at AS "recordedAt",
  m.name AS author,m.handle,r.kind,r.detail AS data
 FROM medical_record_revisions r JOIN members m ON m.clinic=r.clinic AND m.id=r.author_id
 WHERE r.clinic=$1 AND r.patient_id=$2`;

// Explicitly select the frozen public fields. No chart, intake or private text in results.
const visits = `SELECT a.id AS "entryId",0 AS revision,a.id AS "appointmentId",(f.payload->>'at')::timestamptz AS "recordedAt",
 m.name AS author,m.handle,'visit' AS kind,
 jsonb_strip_nulls(jsonb_build_object('label','Consultation','status','completed',
 'detail',COALESCE(c.chart->>'summary',''),'followUp',c.chart->>'followUp','mode',a.terms->>'mode')) AS data
 FROM appointments a JOIN members m ON m.clinic=a.clinic AND m.id=a."doctorId"
 JOIN charts c ON c.clinic=a.clinic AND c."appointmentId"=a.id
 JOIN facts f ON f.clinic=a.clinic AND f.appointment_id=a.id AND f.version=a.version
 WHERE a.clinic=$1 AND a."patientId"=$2 AND a.status='completed'`;

export async function latest(tx: EntityManager, s: Scope) {
  const rows: Revision[] = await tx.query(
    `SELECT DISTINCT ON ("entryId") * FROM (${revisions} AND r.kind<>'review') src ORDER BY "entryId",revision DESC`,
    [s.clinic, s.patient],
  );
  return rows.map(present).sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());
}

export async function history(tx: EntityManager, s: Scope, q: TimelineQuery, limit = 15) {
  const match = q.clinician?.trim().toLowerCase();
  const aliases = match
    ? [...sampleClinicians]
        .filter(([, p]) => p.name.toLowerCase().includes(match))
        .map(([handle]) => handle)
    : [];
  const rows: Revision[] = await tx.query(
    `
 SELECT * FROM (${revisions} UNION ALL ${visits}) t
 WHERE ($3::text IS NULL OR kind=$3) AND ($4::uuid IS NULL OR "entryId"=$4)
 AND ($5::int IS NULL OR "recordedAt">=now()-$5*interval '1 day')
 AND ($6::text IS NULL OR strpos(lower(author),$6)>0 OR handle=ANY($7::text[]))
 ORDER BY "recordedAt" DESC,"entryId",revision DESC LIMIT $8 OFFSET $9`,
    [s.clinic, s.patient, q.kind, q.entryId, q.days, match, aliases, limit + 1, q.offset ?? 0],
  );
  return { items: rows.slice(0, limit).map(present), more: rows.length > limit };
}
