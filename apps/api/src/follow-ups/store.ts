import type { EntityManager } from 'typeorm';
import { type Actor, type Appointment, RuleViolation } from '../appointments/domain';
import { audit } from '../db/audit';
import {
  decide,
  localDay,
  outside,
  validateWindow,
  type Plan,
  type Decision,
  type LinkRequest,
  type ReturnWindow,
} from './domain';

export const planFields = `f.source,f.clinic,f.service_id AS "serviceId",a."doctorId",a."patientId",
 to_char(f.first_day,'YYYY-MM-DD') AS "from",to_char(f.last_day,'YYYY-MM-DD') AS "to",
 f.any_doctor AS "anyDoctor",f.modes,f.state,f.revision,f.help,f.review,
 to_char(f.callback,'YYYY-MM-DD') AS callback,f.booking`;
export const planSource = `follow_ups f JOIN appointments a ON a.clinic=f.clinic AND a.id=f.source`;

export async function findPlan(tx: EntityManager, actor: Actor, id: string, lock = false) {
  const owner =
    actor.role === 'patient'
      ? ' AND a."patientId"=$3'
      : actor.role === 'practitioner'
        ? ' AND a."doctorId"=$3'
        : '';
  const [row] = await tx.query<Plan[]>(
    `SELECT ${planFields} FROM ${planSource}
 WHERE f.clinic=$1 AND f.source=$2${owner} ${lock ? 'FOR UPDATE OF f' : ''}`,
    [actor.clinic, id, ...(owner ? [actor.id] : [])],
  );
  if (!row) throw new RuleViolation('missing');
  return row;
}

async function record(
  tx: EntityManager,
  actor: Actor,
  source: string,
  revision: number,
  action: string,
  detail: { callback?: string; reason?: string; booking?: string; outside?: boolean } = {},
) {
  await tx.query(
    `INSERT INTO follow_up_events(source,revision,action,actor,callback,reason,booking,outside_window)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      source,
      revision,
      action,
      actor.id,
      detail.callback ?? null,
      detail.reason ?? null,
      detail.booking ?? null,
      detail.outside ?? false,
    ],
  );
  await audit(tx, actor, 'follow_up.' + action, source);
}

export async function changePlan(tx: EntityManager, actor: Actor, id: string, input: Decision) {
  const p = await findPlan(tx, actor, id, true);
  const next = decide(p, input, localDay(new Date()));
  await tx.query(
    `UPDATE follow_ups SET first_day=$3,last_day=$4,any_doctor=$5,modes=$6,state=$7,
 revision=$8,help=$9,review=$10,callback=$11 WHERE clinic=$1 AND source=$2`,
    [
      actor.clinic,
      id,
      next.from,
      next.to,
      next.anyDoctor,
      next.modes,
      next.state,
      next.revision,
      next.help,
      next.review,
      next.callback,
    ],
  );
  await record(tx, actor, id, next.revision, input.action, {
    reason: input.action === 'decline' ? input.reason : undefined,
    callback: next.callback ?? undefined,
  });
}

export async function requestPlan(
  tx: EntityManager,
  actor: Actor,
  visit: Appointment,
  p: ReturnWindow,
) {
  if (actor.role !== 'practitioner' || visit.doctorId !== actor.id)
    throw new RuleViolation('missing');
  validateWindow(p, localDay(new Date()));
  await tx.query(
    `INSERT INTO follow_ups(clinic,source,service_id,first_day,last_day,any_doctor,modes)
 VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [
      actor.clinic,
      visit.id,
      visit.terms?.serviceId ?? 'general-consultation',
      p.from,
      p.to,
      p.anyDoctor,
      p.modes,
    ],
  );
  await record(tx, actor, visit.id, 1, 'requested');
}

// All appointment changes use the scheduling transaction, including moves from the ordinary calendar.
export async function linkBooking(
  tx: EntityManager,
  actor: Actor,
  visit: Appointment,
  link: LinkRequest,
) {
  const p = await findPlan(tx, actor, link.source, true);
  if (visit.patientId !== p.patientId) throw new RuleViolation('missing');
  if (p.revision !== link.revision || p.state !== 'open') throw new RuleViolation('stale');
  const terms = visit.terms;
  const late = outside(p, visit.startsAt);
  if (
    !terms ||
    terms.serviceId !== p.serviceId ||
    terms.mode === 'phone' ||
    !p.modes.includes(terms.mode) ||
    (!p.anyDoctor && visit.doctorId !== p.doctorId) ||
    (late && !link.acceptOutside)
  )
    throw new RuleViolation('transition');
  await tx.query(
    `UPDATE follow_ups SET revision=revision+1,booking=$3,state='booked',help=false,review=false,callback=NULL
 WHERE clinic=$1 AND source=$2`,
    [actor.clinic, p.source, visit.id],
  );
  await record(tx, actor, p.source, p.revision + 1, 'booked', {
    booking: visit.id,
    outside: late,
  });
}
export async function trackBooking(
  tx: EntityManager,
  actor: Actor,
  visit: Appointment,
  action: 'cancelled' | 'rescheduled' | 'completed',
) {
  const [p] = await tx.query<Plan[]>(
    `SELECT ${planFields} FROM ${planSource}
 WHERE f.clinic=$1 AND f.booking=$2 AND f.state='booked' FOR UPDATE OF f`,
    [actor.clinic, visit.id],
  );
  if (!p) return;
  const cancelled = action === 'cancelled';
  await tx.query(
    `UPDATE follow_ups SET revision=revision+1,booking=$3,state=$4 WHERE clinic=$1 AND source=$2`,
    [
      actor.clinic,
      p.source,
      cancelled ? null : visit.id,
      cancelled ? 'open' : action === 'completed' ? 'completed' : 'booked',
    ],
  );
  await record(tx, actor, p.source, p.revision + 1, action, {
    booking: visit.id,
    outside: outside(p, visit.startsAt),
  });
}
