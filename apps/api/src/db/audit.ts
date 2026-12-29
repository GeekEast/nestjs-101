import { EntityManager } from 'typeorm';
import type { Actor } from '../appointments/domain';

export async function audit(
  tx: EntityManager,
  actor: Actor,
  action: string,
  target: string,
  reason?: string,
) {
  await tx.query(
    'INSERT INTO audit(clinic, actor_id, action, target,reason) VALUES ($1,$2,$3,$4,$5)',
    [actor.clinic, actor.id, action, target, reason ?? null],
  );
}
