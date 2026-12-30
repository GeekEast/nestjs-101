import type { Order, RefundResult } from '../continuity/refunds';
import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Injectable,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Param,
  ParseUUIDPipe,
  Post,
  RawBodyRequest,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { DataSource } from 'typeorm';
import { Current, Public, Roles } from '../access/access';
import { Actor, RuleViolation } from '../appointments/domain';
import { SETTINGS, Settings } from '../settings';

type Session = Stripe.Checkout.Session;
type Attempt = { attempt: string; session: string | null; cents: number };

export class CheckoutResult {
  @ApiProperty({ enum: ['open', 'paid', 'expired'] }) status!: 'open' | 'paid' | 'expired';
  @ApiProperty({ required: false }) url?: string;
}

@Injectable()
export class SandboxGateway {
  private readonly client?: Stripe;
  constructor(@Inject(SETTINGS) private readonly config: Settings) {
    if (config.stripe)
      this.client = new Stripe(config.stripe.key, { timeout: 6000, maxNetworkRetries: 0 });
  }

  get enabled() {
    return !!this.client;
  }

  get orchestrated() {
    return this.config.durable;
  }

  get polling() {
    return this.config.stripe?.polling === true;
  }

  async checkout({ attempt, session, cents }: Attempt, clinic: string): Promise<Session> {
    if (!this.client || !this.config.stripe) throw new NotFoundException();
    const back = this.config.stripe.origin + '/patient?clinic=' + clinic + '&view=billing';
    try {
      if (session) return await this.client.checkout.sessions.retrieve(session);
      return await this.client.checkout.sessions.create(
        {
          mode: 'payment',
          allowed_payment_method_types: ['card'],
          client_reference_id: attempt,
          success_url: back + '&checkout=return',
          cancel_url: back + '&checkout=cancel',
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: 'aud',
                unit_amount: cents,
                product_data: { name: 'Demo invoice' },
              },
            },
          ],
        },
        { idempotencyKey: attempt },
      );
    } catch {
      // An uncertain response must never trigger a fallback charge.
      throw new ServiceUnavailableException('Could not confirm Stripe Checkout');
    }
  }

  async refund(order: Order): Promise<RefundResult> {
    const client = this.client;
    if (!client || !this.polling || !order.session.startsWith('cs_test_'))
      throw new BadRequestException();
    const session = await client.checkout.sessions.retrieve(order.session);
    if (
      session.livemode !== false ||
      session.status !== 'complete' ||
      session.id !== order.session ||
      session.client_reference_id !== order.attempt ||
      session.payment_status !== 'paid' ||
      session.payment_intent !== order.payment ||
      session.amount_total !== order.cents ||
      session.currency !== 'aud'
    )
      throw new BadRequestException();
    // Reconcile an ambiguous response first. Never issue a second create after the retry window.
    let refund: Stripe.Refund | undefined = order.provider
      ? await client.refunds.retrieve(order.provider)
      : undefined;
    if (!refund) {
      const { data } = await client.refunds.list({ payment_intent: order.payment, limit: 1 });
      if (data.length) refund = data[0];
      else if (order.recent)
        refund = await client.refunds.create(
          {
            payment_intent: order.payment,
            amount: order.cents,
            metadata: { request: order.request },
          },
          { idempotencyKey: order.request },
        );
    }
    if (
      !refund ||
      (order.provider !== null && refund.id !== order.provider) ||
      refund.payment_intent !== order.payment ||
      refund.currency !== 'aud' ||
      refund.amount !== order.cents ||
      refund.metadata?.request !== order.request
    )
      throw new BadRequestException();
    return {
      id: refund.id,
      state:
        refund.status === 'succeeded'
          ? 'succeeded'
          : refund.status === 'pending'
            ? 'pending'
            : 'exception',
    };
  }

  event(body: Buffer | undefined, signature: string | undefined) {
    if (!this.client || !this.config.stripe) throw new NotFoundException();
    if (!this.config.stripe.signingSecret) throw new NotFoundException();
    if (!body || !signature) throw new BadRequestException();
    try {
      return this.client.webhooks.constructEvent(
        body,
        signature,
        this.config.stripe.signingSecret,
      );
    } catch {
      throw new BadRequestException('Invalid webhook');
    }
  }
}

@Injectable()
export class CheckoutService implements OnApplicationBootstrap, OnModuleDestroy {
  constructor(
    private readonly db: DataSource,
    private readonly gateway: SandboxGateway,
  ) {}

  readonly kind = 'stripe-sandbox';
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  onApplicationBootstrap() {
    if (!this.gateway.polling || this.gateway.orchestrated) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = this.reconcileDue()
        .catch(() => {
          console.warn('Sandbox checkout scan failed');
        })
        .finally(() => {
          this.running = undefined;
        });
    }, 10000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }

  async reconcileDue() {
    if (!this.gateway.polling) return;
    // Commit the claim before I/O. A crash delays a read until the next lease.
    const due: (Attempt & { clinic: string; session: string })[] = await this.db.query(`
      WITH due AS (
        SELECT appointment_id FROM invoices
        WHERE status='pending' AND stripe_session IS NOT NULL
          AND (stripe_check_after IS NULL OR stripe_check_after<=now())
        ORDER BY stripe_check_after NULLS FIRST, appointment_id
        LIMIT 4 FOR UPDATE SKIP LOCKED
      ), claimed AS (
        UPDATE invoices i SET stripe_check_after=now()+interval '30 seconds'
          FROM due WHERE i.appointment_id=due.appointment_id
          RETURNING i.stripe_attempt AS attempt, i.stripe_session AS session, i.cents, i.clinic
      )
      SELECT * FROM claimed
    `);
    await Promise.all(
      due.map(async (row) => {
        try {
          if (!row.session.startsWith('cs_test_') || !row.attempt)
            throw Error('Invalid reservation');
          const session = await this.gateway.checkout(row, row.clinic);
          if (session.id !== row.session || session.client_reference_id !== row.attempt)
            throw new Error('Mismatched checkout');
          if (session.status !== 'open') await this.apply(session);
        } catch {
          // A single invalid session must not block or disclose any other invoice.
          console.warn('Sandbox checkout verification deferred');
        }
      }),
    );
  }

  async start(actor: Actor, id: string): Promise<CheckoutResult> {
    if (!this.gateway.enabled) throw new NotFoundException();
    // Reserve before network I/O. Concurrent callers use the same Stripe idempotency key.
    const current = await this.db.transaction(async (tx) => {
      const [row]: (Attempt & { status: string })[] = await tx.query(
        `SELECT i.cents,i.status,i.stripe_attempt AS attempt,i.stripe_session AS session
         FROM invoices i JOIN appointments a ON a.id=i.appointment_id AND a.clinic=i.clinic
         WHERE i.clinic=$1 AND i.appointment_id=$2 AND a."patientId"=$3 FOR UPDATE OF i`,
        [actor.clinic, id, actor.id],
      );
      if (!row) throw new RuleViolation('missing');
      if (row.status !== 'pending') throw new RuleViolation('transition');
      if (!row.attempt) {
        row.attempt = randomUUID();
        await tx.query(
          'UPDATE invoices SET stripe_attempt=$1 WHERE clinic=$2 AND appointment_id=$3',
          [row.attempt, actor.clinic, id],
        );
      }
      return row;
    });
    const session = await this.gateway.checkout(current, actor.clinic);
    if (
      !this.matches(session) ||
      session.client_reference_id !== current.attempt ||
      session.amount_total !== current.cents ||
      (current.session && session.id !== current.session)
    )
      throw new ServiceUnavailableException('Unexpected checkout response');
    if (!current.session) {
      const [saved] = await this.db.query(
        `UPDATE invoices SET stripe_session=$1 WHERE stripe_attempt=$2 AND status='pending'
          AND (stripe_session IS NULL OR stripe_session=$1) RETURNING appointment_id`,
        [session.id, current.attempt],
      );
      if (!saved.length) throw new RuleViolation('transition');
    }
    if (session.status === 'open' && session.url?.startsWith('https://checkout.stripe.com/'))
      return { status: 'open', url: session.url };
    // A returning owner can recover a missing webhook using a fresh provider read.
    return this.apply(session);
  }

  private matches(session: Session) {
    return (
      session.object === 'checkout.session' &&
      session.livemode === false &&
      session.mode === 'payment' &&
      typeof session.id === 'string' &&
      session.id.startsWith('cs_test_') &&
      session.currency === 'aud' &&
      typeof session.client_reference_id === 'string' &&
      !!session.client_reference_id
    );
  }

  async receive(body: Buffer | undefined, signature: string | undefined) {
    const event = this.gateway.event(body, signature);
    if (event.livemode !== false) throw new BadRequestException();
    if (
      event.type !== 'checkout.session.completed' &&
      event.type !== 'checkout.session.expired'
    )
      return;
    const session = event.data.object;
    if (
      !session ||
      session.status !== (event.type === 'checkout.session.completed' ? 'complete' : 'expired')
    )
      throw new BadRequestException();
    await this.apply(session);
  }

  private async apply(session: Session): Promise<CheckoutResult> {
    if (!this.matches(session)) throw new BadRequestException();
    return this.db.transaction(async (tx) => {
      const [row] = await tx.query(
        `SELECT i.appointment_id,i.clinic,i.cents,i.status,i.stripe_payment,a."patientId"
         FROM invoices i JOIN appointments a ON a.id=i.appointment_id AND a.clinic=i.clinic
         WHERE i.stripe_session=$1 AND i.stripe_attempt::text=$2 FOR UPDATE OF i`,
        [session.id, session.client_reference_id],
      );
      if (!row) {
        // Other sessions (including duplicate expiry after release) have no authority here.
        if (session.status === 'expired') return { status: 'expired' as const };
        throw new BadRequestException();
      }
      if (row.cents !== session.amount_total) throw new BadRequestException();
      if (
        session.status === 'expired' &&
        session.payment_status === 'unpaid' &&
        row.status === 'pending'
      ) {
        await tx.query(
          'UPDATE invoices SET stripe_attempt=NULL,stripe_session=NULL,stripe_check_after=NULL WHERE stripe_session=$1',
          [session.id],
        );
        return { status: 'expired' as const };
      }
      const payment = session.payment_intent;
      if (
        session.status !== 'complete' ||
        session.payment_status !== 'paid' ||
        typeof payment !== 'string' ||
        !payment.startsWith('pi_')
      )
        throw new BadRequestException();
      if (
        (row.status === 'paid' || row.status === 'refunded') &&
        row.stripe_payment === payment
      )
        return { status: 'paid' as const };
      if (row.status !== 'pending') throw new RuleViolation('transition');
      await tx.query(
        "UPDATE invoices SET status='paid',channel='card',stripe_payment=$2,stripe_check_after=NULL WHERE stripe_session=$1",
        [session.id, payment],
      );
      await tx.query(
        "INSERT INTO audit(clinic,actor_id,action,target) VALUES ($1,$2,'payment.stripe_sandbox',$3)",
        [row.clinic, row.patientId, row.appointment_id],
      );
      return { status: 'paid' as const };
    });
  }
}

@ApiTags('Sandbox checkout')
@Controller()
export class CheckoutController {
  constructor(
    private readonly commands: CommandBus,
    private readonly checkout: CheckoutService,
  ) {}
  @Post('invoices/:id/checkout')
  @Roles('patient')
  @HttpCode(200)
  @ApiOkResponse({ type: CheckoutResult })
  start(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.commands.execute(new OpenCheckout(actor, id));
  }

  // Stripe authenticates the exact request bytes instead of using a patient cookie.
  @Post('webhooks/stripe')
  @Public()
  @HttpCode(204)
  @ApiNoContentResponse()
  webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature?: string,
  ) {
    return this.checkout.receive(req.rawBody, signature);
  }
}

export class OpenCheckout {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {}
}
@CommandHandler(OpenCheckout)
export class OpenCheckoutHandler implements ICommandHandler<OpenCheckout> {
  constructor(private readonly checkout: CheckoutService) {}
  execute({ actor, id }: OpenCheckout) {
    return this.checkout.start(actor, id);
  }
}
export const checkoutHandlers = [OpenCheckoutHandler];
