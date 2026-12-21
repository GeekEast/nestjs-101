import { EntityManager } from 'typeorm';
import type { Actor } from '../appointments/domain';

export async function audit(tx: EntityManager, actor: Actor, action: string, target: string) {
  await tx.query('INSERT INTO audit(clinic, actor_id, action, target) VALUES ($1,$2,$3,$4)', [
    actor.clinic,
    actor.id,
    action,
    target,
  ]);
}
