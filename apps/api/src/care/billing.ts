import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { DataSource } from 'typeorm';
import { Current, Needs, Roles } from '../access/access';
import { Actor, RuleViolation } from '../appointments/domain';
import { visit } from '../db/appointments';
import { audit } from '../db/audit';
import { sampleClinicians } from '../db/sample-schedule';
import { Page } from '../dto';
import { CheckoutResult } from './checkout';

class PatientInvoice {
  @ApiProperty({ enum: ['stripe-sandbox', 'unavailable'], required: false })
  checkout?: 'stripe-sandbox' | 'unavailable';
  @ApiProperty({ required: false }) inCheckout?: boolean;
  @ApiProperty({ required: false, deprecated: true }) canSimulate?: boolean;
  @ApiProperty({ format: 'uuid' }) appointmentId!: string;
  @ApiProperty() clinician!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty({ type: 'integer', minimum: 1 }) cents!: number;
  @ApiProperty({ enum: ['pending', 'paid', 'refunded'] }) status!:
    'pending' | 'paid' | 'refunded';
  @ApiProperty({ type: String, enum: ['card', 'medicare'], nullable: true })
  channel!: 'card' | 'medicare' | null;
}

class PatientPayment {
  @ApiProperty({ enum: ['card'] }) @IsIn(['card']) channel!: 'card';
}

class Payment {
  @ApiProperty({ enum: ['card', 'medicare'] }) @IsIn(['card', 'medicare']) channel!:
    'card' | 'medicare';
}
export abstract class PaymentProvider {
  abstract readonly kind: 'simulated' | 'stripe-sandbox';
  abstract start(actor: Actor, id: string): Promise<CheckoutResult>;
}

@Injectable()
export class SimulatedPayment implements PaymentProvider {
  readonly kind = 'simulated';
  constructor(private readonly db: DataSource) {}

  async start(actor: Actor, id: string): Promise<CheckoutResult> {
    await this.db.transaction(async (tx) => {
      // Serialize retries and finance actions on the same invoice. Never lock a stranger's bill.
      const [invoice]: (Pick<PatientInvoice, 'status' | 'channel'> & { reserved: boolean })[] =
        await tx.query(
          `SELECT i.status, i.channel, i.stripe_attempt IS NOT NULL AS reserved FROM invoices i
         JOIN appointments a ON a.clinic=i.clinic AND a.id=i.appointment_id
         WHERE i.clinic=$1 AND i.appointment_id=$2 AND a."patientId"=$3 FOR UPDATE OF i`,
          [actor.clinic, id, actor.id],
        );
      if (!invoice) throw new RuleViolation('missing');
      if (invoice.reserved) throw new RuleViolation('transition');
      if (invoice.status === 'paid' && invoice.channel === 'card') return;
      if (invoice.status !== 'pending') throw new RuleViolation('transition');
      await tx.query(
        "UPDATE invoices SET status='paid', channel=$3 WHERE clinic=$1 AND appointment_id=$2",
        [actor.clinic, id, 'card'],
      );
      await audit(tx, actor, 'payment.simulate', id);
    });
    return { status: 'paid' };
  }
}

@ApiTags('Billing')
@Controller('invoices')
export class BillingController {
  constructor(
    private readonly db: DataSource,
    private readonly payments: PaymentProvider,
  ) {}

  @Get()
  @Roles('patient')
  @ApiOkResponse({ type: [PatientInvoice] })
  async list(@Current() actor: Actor, @Query() page: Page): Promise<PatientInvoice[]> {
    const rows: (PatientInvoice & { handle: string; reserved: boolean })[] =
      await this.db.query(
        `SELECT i.appointment_id AS "appointmentId", a."startsAt", i.cents, i.status, i.channel,
              i.stripe_attempt IS NOT NULL AS reserved,m.name AS clinician, m.handle
         FROM invoices i
         JOIN appointments a ON a.clinic=i.clinic AND a.id=i.appointment_id
         JOIN members m ON m.clinic=a.clinic AND m.id=a."doctorId"
        WHERE i.clinic=$1 AND a."patientId"=$2
        ORDER BY (i.status='pending') DESC, a."startsAt" DESC, a.id DESC
        LIMIT $3 OFFSET $4`,
        [actor.clinic, actor.id, page.limit, page.offset],
      );
    return rows.map(({ handle, reserved, ...invoice }) => ({
      ...(reserved || (this.payments.kind === 'stripe-sandbox' && invoice.status === 'pending')
        ? {
            checkout:
              this.payments.kind === 'simulated' && invoice.status === 'pending'
                ? ('unavailable' as const)
                : ('stripe-sandbox' as const),
            inCheckout: reserved && invoice.status === 'pending',
          }
        : {}),
      ...invoice,
      clinician: sampleClinicians.get(handle)?.name ?? invoice.clinician,
    }));
  }

  @Post(':id/payment')
  @Roles('patient')
  @HttpCode(200)
  @ApiOkResponse({ type: CheckoutResult })
  payment(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    if (
      body != null &&
      (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length)
    )
      throw new BadRequestException('Payment takes no input');
    return this.payments.start(actor, id);
  }

  @Post(':id/simulate-payment')
  @Roles('patient')
  @HttpCode(204)
  @ApiNoContentResponse({
    description: 'This invoice is paid by simulated card, including retries.',
  })
  async simulate(
    @Body() _body: PatientPayment,
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    if (this.payments.kind !== 'simulated') throw new RuleViolation('transition');
    await this.payments.start(actor, id);
  }

  @Get(':id')
  @Roles('patient', 'admin')
  async get(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    await visit(this.db.manager, actor, id);
    const [invoice] = await this.db.query(
      'SELECT appointment_id,clinic,cents,status,channel FROM invoices WHERE clinic=$1 AND appointment_id=$2',
      [actor.clinic, id],
    );
    if (!invoice) throw new RuleViolation('missing');
    return invoice;
  }
  @Post(':id/pay')
  @Needs('finance')
  pay(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() body: Payment) {
    if (this.payments.kind === 'stripe-sandbox') throw new RuleViolation('transition');
    return changeSimulation(this.db, actor, id, body.channel);
  }
  @Post(':id/refund')
  @Needs('finance')
  refund(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return changeSimulation(this.db, actor, id);
  }
}
export function changeSimulation(
  db: DataSource,
  actor: Actor,
  id: string,
  channel?: string,
  reason?: string,
) {
  return db.transaction(async (tx) => {
    const [rows] = await tx.query(
      `UPDATE invoices SET status=$3, channel=COALESCE($4,channel), reviewed_at=CASE WHEN $3='refunded' AND review_reason IS NOT NULL THEN COALESCE(reviewed_at,now()) ELSE reviewed_at END
       WHERE clinic=$1 AND appointment_id=$2 AND status=$5 AND stripe_attempt IS NULL RETURNING appointment_id,clinic,cents,status,channel`,
      [
        actor.clinic,
        id,
        channel ? 'paid' : 'refunded',
        channel ?? null,
        channel ? 'pending' : 'paid',
      ],
    );
    if (!rows.length) throw new RuleViolation('transition');
    await audit(tx, actor, channel ? 'payment.simulate' : 'refund.simulate', id, reason);
    return rows[0];
  });
}
