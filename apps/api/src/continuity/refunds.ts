import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { SandboxGateway } from '../care/checkout';
import { type Actor, RuleViolation } from '../appointments/domain';
import { audit } from '../db/audit';

export type Order = {
  clinic: string;
  visit: string;
  payment: string;
  session: string;
  attempt: string;
  cents: number;
  request: string;
  recent: boolean;
  provider: string | null;
  actor: string;
  lease: string;
};
export interface RefundResult {
  id: string;
  state: 'pending' | 'exception' | 'succeeded';
}
export class RequestRefund {
  constructor(
    readonly actor: Actor,
    readonly visit: string,
    readonly retry: boolean,
  ) {}
}
@CommandHandler(RequestRefund)
export class RequestRefundHandler implements ICommandHandler<RequestRefund> {
  constructor(
    private readonly db: DataSource,
    private readonly gateway: SandboxGateway,
  ) {}
  async execute({ actor: a, visit, retry }: RequestRefund) {
    if (a.role !== 'admin' || !a.claims.includes('finance')) throw new BadRequestException();
    if (!this.gateway.enabled || !this.gateway.polling || !this.gateway.orchestrated)
      throw new ServiceUnavailableException();
    await this.db.transaction(async (tx) => {
      const invoice = await tx.query(
        `SELECT 1 FROM invoices WHERE clinic=$1 AND appointment_id=$2 AND status='paid' AND stripe_payment IS NOT NULL
 AND review_reason IS NOT NULL AND reviewed_at IS NULL FOR UPDATE`,
        [a.clinic, visit],
      );
      if (!invoice.length) throw new RuleViolation('transition');
      const claimed = retry
        ? await tx.query(
            `WITH changed AS (UPDATE refund_orders SET state='queued',check_after=NULL
 WHERE clinic=$1 AND visit=$2 AND state='exception' RETURNING visit) SELECT * FROM changed`,
            [a.clinic, visit],
          )
        : await tx.query(
            `INSERT INTO refund_orders(clinic,visit,requested_by,request_id,state)
 VALUES($1,$2,$3,$4,'queued') ON CONFLICT DO NOTHING RETURNING visit`,
            [a.clinic, visit, a.id, randomUUID()],
          );
      if (!claimed.length) throw new RuleViolation('transition');
      await audit(tx, a, retry ? 'refund.retry' : 'refund.requested', visit);
    });
  }
}
// The Temporal activity owns provider I/O. Persist the lease before leaving PostgreSQL.
export async function reconcileRefunds(
  db: DataSource,
  gateway: Pick<SandboxGateway, 'refund'>,
) {
  const due = await db.query<Order[]>(`
 WITH batch AS (
 SELECT visit FROM refund_orders WHERE state IN ('queued','pending') AND (check_after IS NULL OR check_after<=now())
 ORDER BY requested_at LIMIT 3 FOR UPDATE SKIP LOCKED
 ), leased AS (
 UPDATE refund_orders o SET check_after=now()+interval '2 minutes'
 FROM batch b WHERE b.visit=o.visit RETURNING o.*
 )
 SELECT o.clinic,o.visit,o.requested_by AS actor,o.check_after::text AS lease,o.request_id AS request,o.provider_id AS provider,
 o.requested_at>now()-interval '23 hours' AS recent,i.stripe_session AS session,i.stripe_attempt AS attempt,i.stripe_payment AS payment,i.cents
 FROM leased o JOIN invoices i ON i.clinic=o.clinic AND i.appointment_id=o.visit WHERE i.status='paid'`);
  // At most three orders per claim, each with up to three serial provider reads/writes.
  // Drain all started work before surfacing a database failure to Temporal.
  const settled = await Promise.allSettled(due.map(settle));
  if (settled.some((item) => item.status === 'rejected'))
    throw Error('Refund settlement unavailable');

  async function settle(order: Order) {
    let result: RefundResult | undefined;
    try {
      result = await gateway.refund(order);
    } catch {
      /* Unknown outcome needs reconciliation with the same key. */
    }
    await db.transaction(async (tx) => {
      const state = result?.state ?? 'exception';
      const rows = await tx.query(
        `WITH updated AS (UPDATE refund_orders SET state=$3,provider_id=COALESCE($4,provider_id)
 WHERE clinic=$1 AND visit=$2 AND state IN ('queued','pending') AND check_after=$5::timestamptz RETURNING visit) SELECT * FROM updated`,
        [order.clinic, order.visit, state, result?.id, order.lease],
      );
      if (!rows.length) return;
      if (state === 'succeeded') {
        const [changed] = await tx.query(
          `UPDATE invoices SET status='refunded',reviewed_at=now() WHERE clinic=$1 AND appointment_id=$2 AND status='paid' AND stripe_payment=$3 AND cents=$4 RETURNING appointment_id`,
          [order.clinic, order.visit, order.payment, order.cents],
        );
        if (!changed.length) throw new RuleViolation('transition');
      }
      await tx.query('INSERT INTO audit(clinic,actor_id,action,target) VALUES($1,$2,$3,$4)', [
        order.clinic,
        order.actor,
        'refund.' + state,
        order.visit,
      ]);
    });
  }
}
