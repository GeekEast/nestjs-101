import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  CommandHandler,
  QueryHandler,
  type ICommandHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import { DataSource, type EntityManager } from 'typeorm';
import { type Actor, RuleViolation } from '../appointments/domain';
import { sampleClinicians } from '../db/sample-schedule';
import { audit } from '../db/audit';
import type { CareRouting, ActionBoard } from './safety-model';

const names = Object.fromEntries([...sampleClinicians].map(([handle, c]) => [handle, c.name]));
export const endCover =
  'cover_to=NULL,cover_revision=NULL,cover_until=NULL,respond_by=NULL,accepted=false';

export async function activeMember(tx: EntityManager, a: Actor) {
  const [member] = await tx.query(
    "SELECT 1 FROM members WHERE clinic=$1 AND id=$2 AND role=$3 AND access_state='active' FOR SHARE",
    [a.clinic, a.id, a.role],
  );
  if (!member) throw new ForbiddenException();
}

// Check membership again after waiting. A revocation or handover may have won the race.
export async function lockWork(tx: EntityManager, a: Actor, id: string) {
  await activeMember(tx, a);
  const [item] = await tx.query(
    'SELECT id FROM care_items WHERE clinic=$1 AND id=$2 FOR UPDATE',
    [a.clinic, id],
  );
  if (!item) throw new RuleViolation('missing');
}
export class ReadActions {
  constructor(
    readonly actor: Actor,
    readonly offset = 0,
  ) {}
}
const pageSize = 25;
@QueryHandler(ReadActions)
export class ActionsHandler implements IQueryHandler<ReadActions> {
  constructor(private readonly db: DataSource) {}
  execute({ actor: a, offset }: ReadActions) {
    return this.db.transaction('REPEATABLE READ', async (tx) => {
      await activeMember(tx, a);
      const manager = a.role === 'admin',
        patient = a.role === 'patient';
      if (!manager && !patient && a.role !== 'practitioner') throw new ForbiddenException();
      const scope = manager
        ? 'TRUE'
        : patient
          ? `v."patientId"=$2 AND (r.tracking IN ('receipt','requested_discussion') OR (i.kind='message' AND last.author<>$2))`
          : `r.owner=$2 OR (r.route='offered' AND r.cover_to=$2)`;
      // Project only operational metadata to the manager and a prospective substitute.
      const [board] = await tx.query<ActionBoard[]>(
        `WITH allowed AS (
 SELECT r.*,CASE WHEN $5::boolean THEN false WHEN $6::boolean THEN true ELSE r.owner=$2 END AS detail,
 p.name AS patient,i.title, COALESCE($3::jsonb->>d.handle,d.name) AS original_name,
 COALESCE($3::jsonb->>o.handle,o.name) AS owner_name,COALESCE($3::jsonb->>c.handle,c.name) AS recipient
 FROM care_signal r JOIN care_items i ON i.id=r.id AND i.clinic=r.clinic
 JOIN appointments v ON v.clinic=r.clinic AND v.id=i.visit
 JOIN members p ON p.id=v."patientId" AND p.clinic=r.clinic
 JOIN members d ON d.id=r.original AND d.clinic=r.clinic
 LEFT JOIN members o ON o.id=r.owner AND o.clinic=r.clinic
 LEFT JOIN members c ON c.id=r.cover_to AND c.clinic=r.clinic
 LEFT JOIN LATERAL(SELECT author FROM care_entries WHERE item=r.id ORDER BY revision DESC LIMIT 1) last ON $6
 WHERE r.clinic=$1 AND (${scope})
 ), page AS (
 SELECT * FROM allowed ORDER BY owner IS NULL DESC,late DESC,deadline,id LIMIT ${pageSize} OFFSET $4
 )
 SELECT count(*)::int AS total,count(*) FILTER(WHERE late)::int AS overdue,
 count(*) FILTER(WHERE owner IS NULL AND NOT $6)::int AS unowned,
 COALESCE((SELECT json_agg(jsonb_strip_nulls(to_jsonb(view)-'priority') ORDER BY priority DESC,late DESC,due,id) FROM (
 SELECT w.id,w.kind,COALESCE(w.tracking,w.state) AS step,w.revision,w.late,w.escalated,
 w.deadline AS due, w.owner IS NULL AND NOT $6 AS priority,
 CASE WHEN detail THEN title END AS title,
 CASE WHEN detail AND NOT $6 THEN patient END AS patient,
 CASE WHEN NOT $6 THEN owner_name END AS owner,
 CASE WHEN NOT $6 THEN original_name END AS original,
 CASE WHEN $5 THEN original END AS "originalId",
 CASE WHEN $5 THEN fallback END AS "fallbackId",
 CASE WHEN NOT $6 AND route IN ('offered','covered') THEN recipient END AS recipient,
 CASE WHEN NOT $6 THEN route END AS route,
 CASE WHEN NOT $6 AND route IN ('offered','covered') THEN cover_until END AS until,
 CASE WHEN NOT $6 AND route='offered' THEN respond_by END AS "respondBy",
 CASE WHEN NOT $6 AND route='covered' THEN fallback IS NOT NULL END AS "canReturn",
 CASE WHEN NOT $6 AND ($5 OR w.owner=$2) AND EXISTS(SELECT FROM care_alerts l WHERE l.item=w.id AND l.revision=w.revision AND l.kind=w.signal
 AND NOT EXISTS(SELECT FROM care_alert_seen s WHERE s.item=l.item AND s.revision=l.revision AND s.kind=l.kind AND s.reader=$2)) THEN w.signal END AS alert,
 CASE WHEN NOT $6 AND ($5 OR detail) THEN (
 SELECT json_agg(ev) FROM (SELECT l.at,l.action,m.name AS actor,t.name AS recipient FROM audit l
 JOIN members m ON m.clinic=l.clinic AND m.id=l.actor_id
 LEFT JOIN members t ON t.clinic=l.clinic AND t.id::text=l.reason
 WHERE l.clinic=w.clinic AND l.target=w.id AND l.action LIKE 'cover.%' ORDER BY l.seq DESC LIMIT 6) ev) END AS events
 FROM page w) view),'[]') AS items FROM allowed`,
        [a.clinic, a.id, names, offset, manager, patient],
      );
      const clinicians = manager
        ? await tx.query(
            "SELECT id,COALESCE($2::jsonb->>handle,name) AS name FROM members WHERE clinic=$1 AND role='practitioner' AND access_state='active' ORDER BY name",
            [a.clinic, names],
          )
        : [];
      const [recalls] = await tx.query(
        `SELECT count(*)::int AS n FROM follow_ups f JOIN appointments a ON a.clinic=f.clinic AND a.id=f.source
 JOIN members d ON d.clinic=f.clinic AND d.id=a."doctorId" WHERE f.clinic=$1 AND f.state='open' AND ${manager ? "(f.help OR f.review OR f.callback IS NOT NULL OR (NOT f.any_doctor AND d.access_state<>'active'))" : patient ? 'a."patientId"=$2' : 'a."doctorId"=$2 AND f.review'}`,
        manager ? [a.clinic] : [a.clinic, a.id],
      );
      return { ...board, clinicians, recalls: recalls.n };
    });
  }
}

export class RouteItem {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly input: CareRouting,
  ) {}
}
type Routing = {
  revision: number;
  owner: string | null;
  fallback: string | null;
  original: string;
  route: string;
  cover_to: string | null;
  signal?: string;
};
@CommandHandler(RouteItem)
export class RouteHandler implements ICommandHandler<RouteItem> {
  constructor(private readonly db: DataSource) {}
  execute({ actor: a, id, input }: RouteItem) {
    const { action, revision, to, hours, alert } = input;
    const admin = a.role === 'admin';
    if (!admin && a.role !== 'practitioner') throw new ForbiddenException();
    if (action !== 'dismiss' && admin !== ['offer', 'revoke'].includes(action))
      throw new ForbiddenException();
    if (
      (action === 'offer' ? !to || !hours : !!to || !!hours) ||
      (action === 'dismiss') !== !!alert
    )
      throw new BadRequestException();
    return this.db.transaction(async (tx) => {
      await lockWork(tx, a, id);
      const [r] = await tx.query<Routing[]>(
        'SELECT * FROM care_signal WHERE clinic=$1 AND id=$2',
        [a.clinic, id],
      );
      if (!r || (!admin && r.owner !== a.id && r.cover_to !== a.id))
        throw new RuleViolation('missing');
      if (revision !== r.revision) throw new RuleViolation('stale');
      if (action === 'dismiss') {
        if ((!admin && r.owner !== a.id) || r.signal !== alert)
          throw new RuleViolation('stale');
        await tx.query(
          `INSERT INTO care_alert_seen(clinic,item,revision,kind,reader)
 SELECT clinic,item,revision,kind,$5 FROM care_alerts WHERE clinic=$1 AND item=$2 AND revision=$3 AND kind=$4 ON CONFLICT DO NOTHING`,
          [a.clinic, id, revision, alert, a.id],
        );
        return;
      }
      let changes = endCover;
      const args: unknown[] = [a.clinic, id];
      if (action === 'offer') {
        if (
          r.route === 'covered' ||
          r.route === 'offered' ||
          to === r.original ||
          to === r.fallback
        )
          throw new RuleViolation('transition');
        const [candidate] = await tx.query(
          "SELECT access_revision FROM members WHERE clinic=$1 AND id=$2 AND role='practitioner' AND access_state='active' FOR SHARE",
          [a.clinic, to],
        );
        if (!candidate) throw new RuleViolation('missing');
        args.push(to, candidate.access_revision, hours);
        changes =
          "cover_to=$3,cover_revision=$4,accepted=false,respond_by=statement_timestamp()+interval '2 hours',cover_until=statement_timestamp()+$5::int*interval '1 hour'";
      } else if (action === 'accept' || action === 'decline') {
        if (r.route !== 'offered' || r.cover_to !== a.id) throw new RuleViolation('transition');
        if (action === 'accept') changes = 'accepted=true';
      } else if (action === 'return') {
        if (r.route !== 'covered' || r.owner !== a.id || !r.fallback)
          throw new RuleViolation('transition');
        const [back] = await tx.query(
          "SELECT id FROM members WHERE clinic=$1 AND id=$2 AND access_state='active' FOR SHARE",
          [a.clinic, r.fallback],
        );
        if (!back) throw new RuleViolation('stale');
      } else if (!r.cover_to) throw new RuleViolation('transition');
      const result = await tx.query(
        `UPDATE care_items SET ${changes},revision=revision+1,updated_at=clock_timestamp()
 WHERE clinic=$1 AND id=$2 ${action === 'accept' ? 'AND respond_by>clock_timestamp()' : ''} RETURNING id`,
        args,
      );
      if (!result[1]) throw new RuleViolation('stale');
      await audit(tx, a, 'cover.' + action, id, to ?? r.cover_to ?? undefined);
    });
  }
}
export const safetyHandlers = [ActionsHandler, RouteHandler];
