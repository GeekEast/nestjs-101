import type { DataSource, EntityManager } from 'typeorm';
import type { Clinic } from '@careflow/contracts';
import { RuleViolation, type Actor } from '../appointments/domain';
import { audit } from '../db/audit';

// Called with the slot locked. Neither joining nor publishing new hours makes an offer.
export async function offerOpening(
  tx: EntityManager,
  clinic: Clinic,
  slot: string,
  releasedBy: string,
) {
  // A public booking can be cancelled again before an overdue sweep recovers.
  await tx.query(
    `UPDATE cancellation_list SET state='expired',closed_at=clock_timestamp()
 WHERE slot_id=$1 AND state='offered' AND deadline<=clock_timestamp()`,
    [slot],
  );
  await tx.query(
    `WITH opening AS (
 SELECT s.*,s."startsAt" AT TIME ZONE 'Australia/Sydney' AS local_time
 FROM slots s JOIN members d ON d.clinic=s.clinic AND d.id=s."doctorId" AND d.access_state='active' AND d.role='practitioner'
 WHERE s.id=$2 AND s.clinic=$1 AND s.published AND s."startsAt">clock_timestamp()+interval '3 minutes'
 AND NOT EXISTS (SELECT FROM appointments a WHERE a.clinic=s.clinic AND a."slotId"=s.id AND a.status<>'cancelled')
 ), candidate AS (
 SELECT w.seq,s."startsAt" FROM opening s
 JOIN cancellation_list w ON w.clinic=s.clinic AND w.option_id=ANY(s.option_ids)
 JOIN members m ON m.id=w.patient_id AND m.clinic=w.clinic AND m.access_state='active'
 JOIN service_options o ON o.clinic=w.clinic AND o.id=w.option_id
 JOIN healthcare_services h ON h.clinic=o.clinic AND h.id=o.service_id AND h.active
 WHERE w.state='waiting' AND w.patient_id<>$3 AND (w.preferred IS NULL OR w.preferred=s."doctorId")
 AND (o.location_id IS NULL OR EXISTS(SELECT FROM locations l WHERE l.clinic=o.clinic AND l.id=o.location_id AND l.active))
 AND s.local_time::date<=w.through
 AND (w.period='any' OR w.period=CASE WHEN s.local_time::time < time '12:00' THEN 'morning' ELSE 'afternoon' END)
 AND NOT EXISTS(SELECT FROM appointments a WHERE a.clinic=w.clinic AND a."patientId"=w.patient_id AND a.status<>'cancelled'
 AND a."startsAt"=s."startsAt")
 ORDER BY w.seq LIMIT 1 FOR UPDATE OF w
 )
 UPDATE cancellation_list w SET slot_id=$2, released_by=$3,state='offered',offered_at=clock_timestamp(),
 deadline=least(clock_timestamp()+interval '10 minutes',c."startsAt"-interval '2 minutes')
 FROM candidate c WHERE w.seq=c.seq AND w.state='waiting'`,
    [clinic, slot, releasedBy],
  );
}

export async function acceptOffer(
  tx: EntityManager,
  actor: Actor,
  id: string,
  slot: string,
  option?: string,
) {
  const [, count] = await tx.query(
    `UPDATE cancellation_list SET state='accepted',closed_at=clock_timestamp()
 WHERE clinic=$1 AND id=$2 AND patient_id=$3 AND slot_id=$4 AND option_id=$5 AND state='offered'
 AND deadline>clock_timestamp()`,
    [actor.clinic, id, actor.id, slot, option],
  );
  if (!count) throw new RuleViolation('stale');
  await audit(tx, actor, 'waitlist.accepted', id);
}

// Acquire the slot before the entry, the same order as the booking transaction.
export async function finishRequest(
  tx: EntityManager,
  id: string,
  actor?: Actor,
  expected?: 'waiting' | 'offered',
) {
  const [entry] = await tx.query(
    `SELECT clinic,slot_id,patient_id,released_by FROM cancellation_list
 WHERE id=$1 AND state IN ('waiting','offered') AND ($2::text IS NULL OR clinic=$2)
 AND ($3::uuid IS NULL OR patient_id=$3)`,
    [id, actor?.clinic, actor?.role === 'patient' ? actor.id : null],
  );
  if (!entry) {
    if (actor) throw new RuleViolation('missing');
    return;
  }
  if (entry.slot_id)
    await tx.query('SELECT id FROM slots WHERE id=$1 FOR UPDATE', [entry.slot_id]);
  const state = !actor
    ? 'expired'
    : actor.role !== 'patient'
      ? 'removed'
      : expected === 'offered'
        ? 'declined'
        : 'left';
  const [closed, changed] = await tx.query(
    `UPDATE cancellation_list SET state=$2,closed_at=clock_timestamp()
 WHERE id=$1 AND slot_id IS NOT DISTINCT FROM $3::uuid
 AND CASE WHEN $4::text IS NULL THEN
 (state='offered' AND deadline<=clock_timestamp()) OR
 (state='waiting' AND through<(now() AT TIME ZONE 'Australia/Sydney')::date)
 ELSE state=$4 AND (state<>'offered' OR deadline>clock_timestamp()) END
 RETURNING deadline + interval '90 seconds' > closed_at AS handoff`,
    [id, state, entry.slot_id, expected],
  );
  if (!changed) {
    if (actor) throw new RuleViolation('stale');
    return;
  }
  if (actor) await audit(tx, actor, 'waitlist.' + state, id);
  if (entry.slot_id && closed[0].handoff)
    await offerOpening(tx, entry.clinic, entry.slot_id, entry.released_by);
}

export async function expireRequests(db: DataSource) {
  const due = await db.query<{ id: string }[]>(`SELECT id FROM cancellation_list
 WHERE (state='offered' AND deadline<=now()) OR
 (state='waiting' AND through<(now() AT TIME ZONE 'Australia/Sydney')::date)
 ORDER BY deadline NULLS LAST,seq LIMIT 25`);
  for (const { id } of due) await db.transaction((tx) => finishRequest(tx, id));
}
