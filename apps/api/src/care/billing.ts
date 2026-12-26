import {
  Body,
  Controller,
  Get,
  HttpCode,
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
import { SandboxGateway } from './checkout';

class PatientInvoice {
  @ApiProperty({ enum: ['stripe-sandbox', 'unavailable'], required: false })
  checkout?: 'stripe-sandbox' | 'unavailable';
  @ApiProperty({ required: false }) inCheckout?: boolean;
  @ApiProperty({ required: false }) canSimulate?: boolean;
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
@ApiTags('Simulated billing')
@Controller('invoices')
export class BillingController {
  constructor(
    private readonly db: DataSource,
    private readonly gateway: SandboxGateway,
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
      ...(reserved || (this.gateway.enabled && invoice.status === 'pending')
        ? {
            checkout:
              !this.gateway.enabled && invoice.status === 'pending'
                ? ('unavailable' as const)
                : ('stripe-sandbox' as const),
            ...(this.gateway.dual && !reserved ? { canSimulate: true } : {}),
            inCheckout: reserved && invoice.status === 'pending',
          }
        : {}),
      ...invoice,
      clinician: sampleClinicians.get(handle)?.name ?? invoice.clinician,
    }));
  }

  @Post(':id/simulate-payment')
  @Roles('patient')
  @HttpCode(204)
  @ApiNoContentResponse({
    description: 'This invoice is paid by simulated card, including retries.',
  })
  async simulate(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: PatientPayment,
  ) {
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
      if (invoice.reserved || (this.gateway.enabled && !this.gateway.dual))
        throw new RuleViolation('transition');
      if (invoice.status === 'paid' && invoice.channel === body.channel) return;
      if (invoice.status !== 'pending') throw new RuleViolation('transition');
      await tx.query(
        "UPDATE invoices SET status='paid', channel=$3 WHERE clinic=$1 AND appointment_id=$2",
        [actor.clinic, id, body.channel],
      );
      await audit(tx, actor, 'payment.simulate', id);
    });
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
    if (this.gateway.enabled && !this.gateway.dual) throw new RuleViolation('transition');
    return this.change(actor, id, body.channel);
  }
  @Post(':id/refund')
  @Needs('finance')
  refund(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.change(actor, id);
  }
  private change(actor: Actor, id: string, channel?: string) {
    return this.db.transaction(async (tx) => {
      const [rows] = await tx.query(
        `UPDATE invoices SET status=$3, channel=COALESCE($4,channel)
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
      await audit(tx, actor, channel ? 'payment.simulate' : 'refund.simulate', id);
      return rows[0];
    });
  }
}
