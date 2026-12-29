import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { Change } from './timing';

// This lease belongs to the Temporal destination only. No transaction spans the RPC.
export async function forward(db: DataSource, signal: (change: Change) => Promise<void>) {
  const lease = randomUUID();
  const [claim] = await db.query(
    `WITH candidate AS (
  SELECT event_id FROM notification_outbox WHERE accepted_at IS NULL AND available_at<=now()
  ORDER BY available_at, seq LIMIT 1 FOR UPDATE SKIP LOCKED
 ), leased AS (
  UPDATE notification_outbox SET lease=$1,available_at=now()+interval '30 seconds'
  FROM candidate WHERE notification_outbox.event_id=candidate.event_id RETURNING notification_outbox.event_id
 ) SELECT f.id,f.appointment_id,f.version,f.clinic FROM leased JOIN facts f ON f.id=leased.event_id`,
    [lease],
  );
  if (!claim) return false;
  await signal({
    clinic: claim.clinic,
    appointmentId: claim.appointment_id,
    version: claim.version,
  });
  await db.query(
    'UPDATE notification_outbox SET accepted_at=now(),lease=NULL WHERE event_id=$1 AND lease=$2',
    [claim.id, lease],
  );
  return true;
}
