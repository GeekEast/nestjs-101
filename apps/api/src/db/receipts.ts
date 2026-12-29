import type { EntityManager } from 'typeorm';
import { createHash } from 'node:crypto';
import { Actor, Appointment, canSee, RuleViolation } from '../appointments/domain';
import type { Change } from '../appointments/port';

const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function reserve(tx: EntityManager, actor: Actor, change: Change) {
  const { key, ...command } = change;
  if (!key) return;
  const scope = hash([actor.clinic, actor.id, actor.role, key]);
  // Commands are reconstructed from validated fields in a fixed order at the HTTP boundary.
  const fingerprint = hash(command);
  // A hash collision can serialize unrelated writers. Lookup always uses the full scope.
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [scope]);
  await tx.query('DELETE FROM request_receipts WHERE scope=$1 AND expires_at<=now()', [scope]);
  const [record]: { fingerprint: string; response: Appointment }[] = await tx.query(
    'SELECT fingerprint,response FROM request_receipts WHERE scope=$1',
    [scope],
  );
  if (record) {
    if (record.fingerprint !== fingerprint) throw new RuleViolation('key_reused');
    if (!canSee(actor, record.response)) throw new RuleViolation('missing');
    return { reply: { ...record.response, startsAt: new Date(record.response.startsAt) } };
  }
  return {
    save: async (response: Appointment) => {
      await tx.query(
        'INSERT INTO request_receipts(scope,fingerprint,response) VALUES($1,$2,$3)',
        [scope, fingerprint, response],
      );
      // Bounded work on successful writes. Expiry does not depend on the sweep.
      await tx.query(`DELETE FROM request_receipts WHERE scope IN (
      SELECT scope FROM request_receipts WHERE expires_at<=now() ORDER BY expires_at LIMIT 16 FOR UPDATE SKIP LOCKED)`);
    },
  };
}
