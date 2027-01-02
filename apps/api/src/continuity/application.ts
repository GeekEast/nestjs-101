import { BadRequestException } from '@nestjs/common';
import {
  CommandHandler,
  QueryHandler,
  type ICommandHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import { isISO8601, isUUID } from 'class-validator';
import { DataSource, type EntityManager } from 'typeorm';
import { type Actor, RuleViolation } from '../appointments/domain';
import { audit } from '../db/audit';
import { sampleClinicians } from '../db/sample-schedule';
import type {
  HistoryPage,
  CareSearch,
  CareBoard,
  CareChange,
  CareItem,
  Entry,
  NewItem,
} from './model';
import { safetyHandlers, activeMember, lockWork, endCover } from './safety';
import { begin, progress, trackingChange } from './policy';

const display = (handle: string, name: string) => sampleClinicians.get(handle)?.name ?? name;
type Named = { id: string; name: string; handle: string };

const support = (a: Actor) => a.role === 'admin' || a.role === 'receptionist';
const visitScope = (a: Actor) =>
  a.role === 'patient'
    ? 'a."patientId"=$2'
    : a.role === 'practitioner'
      ? 'a."doctorId"=$2'
      : 'FALSE';
const visible = (a: Actor) =>
  support(a)
    ? "i.kind='reception'"
    : a.role === 'patient'
      ? "a.\"patientId\"=$2 AND i.kind<>'task' AND i.state<>'draft'"
      : `(w.owner=$2 OR (i.kind='task' AND w.route<>'covered' AND a."doctorId"=$2))`;
const fromItem = ` FROM care_items i JOIN appointments a ON a.clinic=i.clinic AND a.id=i.visit
 LEFT JOIN care_responsibility w ON w.id=i.id AND w.clinic=i.clinic `;
const scope = (a: Actor) => "i.clinic=$1 AND a.status='completed' AND (" + visible(a) + ')';
const medicationList = `SELECT DISTINCT ON (entry_id) entry_id AS id,revision,detail->>'label' AS name,
 detail->>'detail' AS detail,detail->>'status' AS status,detail->>'verification' AS verification
 FROM medical_record_revisions WHERE clinic=$1 AND patient_id=$2 AND kind='medication' ORDER BY entry_id,revision DESC`;
const clinicianNames = Object.fromEntries(
  [...sampleClinicians].map(([handle, clinician]) => [handle, clinician.name]),
);
const visitLimit = 50;

// Keep the six fractional digits from PostgreSQL: JS Dates round away tied microseconds.
const stampFor = (column: string) =>
  `to_char(${column} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
function position(cursor?: string) {
  if (!cursor) return [null, null];
  const [time, id, ...extra] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (
    extra.length ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/.test(time) ||
    !isISO8601(time, { strict: true }) ||
    time.startsWith('0000') ||
    typeof id !== 'string' ||
    !isUUID(id)
  )
    throw new BadRequestException();
  return [time, id];
}
function cursor(row: { updated: string; id: string }) {
  return Buffer.from(row.updated + '|' + row.id).toString('base64url');
}

export class ReadCare {
  constructor(
    readonly actor: Actor,
    readonly query?: CareSearch,
  ) {}
}
@QueryHandler(ReadCare)
class BoardHandler implements IQueryHandler<ReadCare> {
  constructor(private readonly db: DataSource) {}
  async execute({ actor: a, query }: ReadCare): Promise<CareBoard> {
    const params = [a.clinic, a.id];
    // GET remains available to older portals during independent rollout and rollback.
    const limit = query ? (query.limit ?? 25) : null;
    // Cover changes can advance an item without a message. Only lagging receipts need
    // the latest entry revision. Count and page narrow authorized rows in one snapshot.
    // Join names for text search or for the final page and independently scoped focus.
    const [board] = await this.db.query<
      Pick<CareBoard, 'items' | 'total' | 'overdue' | 'unread' | 'focused'>[]
    >(
      `WITH allowed AS (
 SELECT i.id,i.updated_at,i.kind,i.assigned,COALESCE(i.next_check,i.due) AS due,
 CASE WHEN w.route='covered' AND w.owner=$2 THEN true END AS covered,
 ($5::text='' OR strpos(lower(i.title || ' ' || p.name || ' ' || COALESCE($3::jsonb ->> d.handle,d.name)),lower($5))>0) AS searched,
 CASE WHEN r.item IS NULL THEN true WHEN r.revision>=i.revision THEN false
 ELSE r.revision<COALESCE((SELECT max(e.revision) FROM care_entries e WHERE e.item=i.id),i.revision) END AS unread,
 i.state NOT IN ('approved','declined','cancelled','resolved','completed','reviewed') OR COALESCE(i.tracking<>'closed',false) AS active
 ${fromItem}
 LEFT JOIN members p ON $5::text<>'' AND p.clinic=a.clinic AND p.id=a."patientId"
 LEFT JOIN members d ON $5::text<>'' AND d.clinic=a.clinic AND d.id=a."doctorId"
 LEFT JOIN care_seen r ON r.item=i.id AND r.reader=$2
 WHERE ${scope(a)}
 ), dated AS (
 SELECT *, active AND due < (now() AT TIME ZONE 'Australia/Sydney')::date AS late
 FROM allowed
 ), scoped AS MATERIALIZED (
 SELECT id,updated_at,covered,late,unread, searched AND ($4::text IS NULL OR kind=$4)
 AND CASE $6::text WHEN 'active' THEN active WHEN 'unread' THEN unread
 WHEN 'mine' THEN active AND (assigned=$2 OR covered) WHEN 'overdue' THEN late ELSE TRUE END AS matches
 FROM dated
 ), counts AS (
 SELECT count(*) FILTER (WHERE unread)::int AS unread,
 count(*) FILTER (WHERE late)::int AS overdue, count(*) FILTER (WHERE matches)::int AS total
 FROM scoped
 ), page AS (
 SELECT * FROM scoped WHERE matches AND ($7::timestamptz IS NULL OR updated_at < $7 OR (updated_at=$7 AND id>$8::uuid))
 ORDER BY updated_at DESC,id LIMIT $9
 ), details AS (
 SELECT i.id,i.title,i.state,i.visit,i.kind,i.revision,coalesce(i.next_check,i.due) AS due,i.assigned,
 ${stampFor('i.updated_at')} AS updated,p.name AS patient,COALESCE($3::jsonb ->> d.handle,d.name) AS doctor,
 s.unread,i.kind='task' AND i.state='assigned' AND a."doctorId"=$2 AS "canAssign",i.tracking,s.covered,s.focused
 FROM (SELECT id,unread,covered,false AS focused FROM page
 UNION ALL SELECT id,unread,covered,true FROM scoped WHERE id=$10::uuid) s
 JOIN care_items i ON i.id=s.id AND i.clinic=$1
 JOIN appointments a ON a.clinic=i.clinic AND a.id=i.visit
 JOIN members p ON p.clinic=a.clinic AND p.id=a."patientId"
 JOIN members d ON d.clinic=a.clinic AND d.id=a."doctorId"
 )
 SELECT counts.*,
 (SELECT to_jsonb(f)-'focused' FROM details f WHERE focused) AS focused,
 COALESCE((SELECT jsonb_agg(to_jsonb(p)-'focused' ORDER BY updated DESC,id) FROM details p WHERE NOT focused),'[]') AS items
 FROM counts`,
      [
        ...params,
        clinicianNames,
        query?.kind,
        query?.search?.trim() ?? '',
        query?.status ?? 'all',
        ...position(query?.after),
        limit === null ? null : limit + 1,
        query?.selected,
      ],
    );
    if (!board.focused) delete board.focused;
    const next =
      limit && board.items.length > limit ? cursor(board.items[limit - 1]) : undefined;
    if (next) board.items.pop();
    const visits = support(a)
      ? []
      : await this.db.query<(Named & { stamp: string; updated: string })[]>(
          `
 SELECT a.id,to_char(a."startsAt" AT TIME ZONE 'Australia/Sydney','DD Mon YYYY HH24:MI') AS stamp,m.name,m.handle,
 ${stampFor('a."startsAt"')} AS updated
 FROM appointments a JOIN members m ON m.clinic=a.clinic AND m.id=a."${a.role === 'patient' ? 'doctorId' : 'patientId'}"
 WHERE a.clinic=$1 AND ${visitScope(a)} AND a.status='completed'
 AND ($3::timestamptz IS NULL OR a."startsAt"<$3 OR (a."startsAt"=$3 AND a.id>$4::uuid))
 ORDER BY a."startsAt" DESC,a.id LIMIT $5`,
          [...params, ...position(query?.visitAfter), query ? visitLimit + 1 : null],
        );
    const nextVisit =
      query && visits.length > visitLimit ? cursor(visits[visitLimit - 1]) : undefined;
    if (nextVisit) visits.pop();
    const staff =
      a.role === 'practitioner'
        ? await this.db.query<Named[]>(
            "SELECT id,name,handle FROM members WHERE clinic=$1 AND role='practitioner' AND access_state='active' ORDER BY name",
            [a.clinic],
          )
        : [];
    const medicines =
      a.role === 'patient'
        ? await this.db.query<CareBoard['medicines']>(
            `SELECT id,revision,name,detail,status FROM (${medicationList}) m
 WHERE status!='entered-in-error' AND verification='confirmed' ORDER BY name`,
            params,
          )
        : [];
    return {
      ...board,
      next,
      nextVisit,
      visits: visits.map((v) => ({
        id: v.id,
        name: v.stamp + ' · ' + (a.role === 'patient' ? display(v.handle, v.name) : v.name),
      })),
      staff: staff.map((s) => ({ id: s.id, name: display(s.handle, s.name) })),
      medicines,
    };
  }
}

type Locked = { tracking: string | null; late: boolean; has_cover: boolean } & Pick<
  CareItem,
  'kind' | 'state' | 'revision' | 'assigned'
> & {
    medicine: string;
    medicine_revision: number;
    patientId: string;
    doctorId: string;
  };
async function find(tx: EntityManager, a: Actor, id: string, lock = false) {
  const [row] = await tx.query<Locked[]>(
    `SELECT i.kind,i.state,i.revision,i.assigned,i.medicine,i.medicine_revision,i.tracking,w.late,(i.cover_to IS NOT NULL) AS has_cover,a."patientId",a."doctorId"
 ${fromItem} WHERE ${scope(a)} AND i.id=$3 AND $2::uuid IS NOT NULL ${lock ? 'FOR UPDATE OF i' : ''}`,
    [a.clinic, a.id, id],
  );
  if (!row) throw new RuleViolation('missing');
  return row;
}
export class ReadEntries {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly page: HistoryPage,
  ) {}
}
@QueryHandler(ReadEntries)
class EntriesHandler implements IQueryHandler<ReadEntries> {
  constructor(private readonly db: DataSource) {}
  execute({ actor: a, id, page }: ReadEntries) {
    return this.db.transaction('REPEATABLE READ', async (tx) => {
      await activeMember(tx, a);
      const row = await find(tx, a, id);
      if (a.role === 'practitioner') await audit(tx, a, 'continuity.opened', id);
      const entries = await tx.query<(Entry & { handle: string; role: string })[]>(
        `SELECT e.action,e.body,e.revision,e.at,m.name AS author,m.handle,m.role FROM care_entries e
 JOIN members m ON m.id=e.author AND m.clinic=e.clinic
 WHERE e.clinic=$1 AND e.item=$2 AND ($3 OR e.action NOT IN ('result','response'))
 AND ($4::int IS NULL OR e.revision<$4) ORDER BY e.revision DESC LIMIT $5`,
        [
          a.clinic,
          id,
          a.role !== 'patient' || row.state === 'reviewed',
          page.before,
          page.limit ?? (page.before ? 25 : null),
        ],
      );
      return entries.reverse().map(({ handle, role, ...e }) => ({
        ...e,
        author:
          role === 'practitioner'
            ? display(handle, e.author)
            : a.role === 'patient' && role !== 'patient'
              ? 'Reception'
              : e.author,
      }));
    });
  }
}
async function available(tx: EntityManager, clinic: string, id: string) {
  const rows = await tx.query(
    "SELECT id FROM members WHERE clinic=$1 AND id=$2 AND role='practitioner' AND access_state='active' FOR SHARE",
    [clinic, id],
  );
  if (!rows.length) throw new RuleViolation('missing');
}
async function medicine(
  tx: EntityManager,
  clinic: string,
  patient: string,
  id: string,
  revision: number,
) {
  await tx.query(
    'SELECT patient_id FROM medical_records WHERE clinic=$1 AND patient_id=$2 FOR UPDATE',
    [clinic, patient],
  );
  const [drug] = await tx.query<{ name: string; detail: string }[]>(
    `SELECT name,detail FROM (${medicationList}) m
 WHERE id=$3 AND revision=$4 AND status='active' AND verification='confirmed'`,
    [clinic, patient, id, revision],
  );
  if (!drug) throw new RuleViolation('stale');
  return drug;
}
async function seen(tx: EntityManager, a: Actor, id: string, revision: number) {
  await tx.query(
    `INSERT INTO care_seen(clinic,item,reader,revision) VALUES($1,$2,$3,$4)
 ON CONFLICT(item,reader) DO UPDATE SET revision=GREATEST(care_seen.revision,excluded.revision)`,
    [a.clinic, id, a.id, revision],
  );
}
async function append(
  tx: EntityManager,
  a: Actor,
  id: string,
  revision: number,
  action: string,
  body: string,
) {
  await tx.query(
    'INSERT INTO care_entries(clinic,item,author,revision,action,body) VALUES($1,$2,$3,$4,$5,$6)',
    [a.clinic, id, a.id, revision, action, body.trim()],
  );
  await seen(tx, a, id, revision);
  await audit(tx, a, 'continuity.' + action, id);
}
export class OpenItem {
  constructor(
    readonly actor: Actor,
    readonly item: NewItem,
  ) {}
}
@CommandHandler(OpenItem)
class OpenHandler implements ICommandHandler<OpenItem> {
  constructor(private readonly db: DataSource) {}
  async execute({ actor: a, item: i }: OpenItem) {
    const state = begin(a.role, i);
    await this.db.transaction(async (tx) => {
      const [visit] = await tx.query<{ patientId: string }[]>(
        `SELECT "patientId" FROM appointments a WHERE clinic=$1 AND ${visitScope(a)} AND a.id=$3 AND status='completed'`,
        [a.clinic, a.id, i.visit],
      );
      if (!visit) throw new RuleViolation('missing');
      if (i.assigned) await available(tx, a.clinic, i.assigned);
      const drug =
        i.medicine && i.medicineRevision
          ? await medicine(tx, a.clinic, visit.patientId, i.medicine, i.medicineRevision)
          : undefined;
      const rows = await tx.query(
        `INSERT INTO care_items(id,clinic,visit,kind,title,state,revision,due,assigned,medicine,medicine_revision)
 VALUES($1,$2,$3,$4,$5,$6,1,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`,
        [
          i.id,
          a.clinic,
          i.visit,
          i.kind,
          drug?.name ?? i.title.trim(),
          state,
          i.due,
          i.assigned,
          i.medicine,
          i.medicineRevision,
        ],
      );
      if (!rows.length) throw new RuleViolation('transition');
      await append(tx, a, i.id, 1, i.kind, drug ? drug.detail + '\n' + i.body : i.body);
    });
  }
}
export class ChangeItem {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly input: CareChange,
  ) {}
}
@CommandHandler(ChangeItem)
class ChangeHandler implements ICommandHandler<ChangeItem> {
  constructor(private readonly db: DataSource) {}
  async execute({ actor: a, id, input }: ChangeItem) {
    await this.db.transaction(async (tx) => {
      await lockWork(tx, a, id);
      const item = await find(tx, a, id, true);
      const { action, revision, assigned } = input;
      if (revision !== item.revision) throw new RuleViolation('stale');
      if (action === 'read') return seen(tx, a, id, revision);
      const next = trackingChange(
        item.kind,
        item.state,
        item.tracking,
        a.role,
        input,
        item.late,
      );
      if (
        next &&
        (assigned ||
          (action !== 'acknowledge' && !input.body?.trim()) ||
          (input.body?.length ?? 0) > 4000 ||
          input.body?.includes('\0'))
      )
        throw new BadRequestException();
      const state = next?.state ?? progress(a.role, item.kind, item.state, input);
      if (assigned) {
        if (a.id !== item.doctorId) throw new BadRequestException();
        await available(tx, a.clinic, assigned);
      }
      if (action === 'approve')
        await medicine(tx, a.clinic, item.patientId, item.medicine, item.medicine_revision);
      const finished =
        next?.tracking === 'closed' ||
        (!next &&
          ['completed', 'declined', 'cancelled', 'approved', 'resolved', 'reviewed'].includes(
            state,
          ));
      await tx.query(
        `UPDATE care_items SET revision=revision+1,state=$3,updated_at=clock_timestamp(),assigned=COALESCE($4,assigned),
      tracking=$5, next_check=CASE WHEN $6::int IS NOT NULL THEN (statement_timestamp() AT TIME ZONE 'Australia/Sydney')::date+$6::int END
      ${finished || assigned ? ',' + endCover : ''}
      WHERE clinic=$1 AND id=$2`,
        [a.clinic, id, state, assigned, next?.tracking, next?.days],
      );
      if ((finished || assigned) && item.has_cover) await audit(tx, a, 'cover.ended', id);
      await append(tx, a, id, revision + 1, action, input.body ?? '');
    });
  }
}
export const careHandlers = [
  ...safetyHandlers,
  OpenHandler,
  ChangeHandler,
  BoardHandler,
  EntriesHandler,
];
