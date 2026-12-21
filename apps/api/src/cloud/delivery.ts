import { randomUUID } from 'node:crypto';
import { isUUID } from 'class-validator';
import { DataSource } from 'typeorm';

// A single statement commits the claim before any network I/O. A replacement
// relay may reclaim an expired row while the first publisher is still alive.
export async function publishNext(db: DataSource, send: (eventId: string) => Promise<void>) {
  const token = randomUUID();
  const [claim]: { event_id: string }[] = await db.query(
    `
    WITH candidate AS (
      SELECT event_id FROM outbox
      WHERE sent_at IS NULL AND (leased_until IS NULL OR leased_until <= now())
      ORDER BY seq LIMIT 1 FOR UPDATE SKIP LOCKED
    ), claimed AS (
      UPDATE outbox o SET lease=$1,leased_until=now()+interval '30 seconds'
      FROM candidate c WHERE o.event_id=c.event_id RETURNING o.event_id
    ) SELECT event_id FROM claimed`,
    [token],
  );
  if (!claim) return false;
  await send(claim.event_id);
  const [, count] = await db.query(
    'UPDATE outbox SET sent_at=now(),lease=NULL,leased_until=NULL WHERE event_id=$1 AND lease=$2',
    [claim.event_id, token],
  );
  return count === 1;
}

// The SQS body is just a fact ID. A valid duplicate is safe to delete.
// Invalid and unknown IDs stay unacknowledged for the queue's redrive policy.
export async function consumeActivity(db: DataSource, id: string, ack: () => Promise<void>) {
  if (!isUUID(id)) return false;
  const [row] = await db.query(
    `
    WITH known AS (SELECT id FROM facts WHERE id=$1),
         receipt AS (INSERT INTO activity_inbox(event_id) SELECT id FROM known
                     ON CONFLICT DO NOTHING)
    SELECT id FROM known`,
    [id],
  );
  if (!row) return false;
  await ack();
  return true;
}
