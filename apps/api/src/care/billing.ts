import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { DataSource } from 'typeorm';
import { Current, Needs, Roles } from '../access/access';
import { Actor, RuleViolation } from '../appointments/domain';
import { visit } from '../db/appointments';
import { audit } from '../db/audit';

class Payment {
  @ApiProperty({ enum: ['card', 'medicare'] }) @IsIn(['card', 'medicare']) channel!:
    'card' | 'medicare';
}
@ApiTags('Simulated billing')
@Controller('invoices/:id')
export class BillingController {
  constructor(private readonly db: DataSource) {}
  @Get()
  @Roles('patient', 'admin')
  async get(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    await visit(this.db.manager, actor, id);
    const [invoice] = await this.db.query(
      'SELECT * FROM invoices WHERE clinic=$1 AND appointment_id=$2',
      [actor.clinic, id],
    );
    if (!invoice) throw new RuleViolation('missing');
    return invoice;
  }
  @Post('pay')
  @Needs('finance')
  pay(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() body: Payment) {
    return this.change(actor, id, body.channel);
  }
  @Post('refund')
  @Needs('finance')
  refund(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.change(actor, id);
  }
  private change(actor: Actor, id: string, channel?: string) {
    return this.db.transaction(async (tx) => {
      const [rows] = await tx.query(
        `UPDATE invoices SET status=$3, channel=COALESCE($4,channel)
       WHERE clinic=$1 AND appointment_id=$2 AND status=$5 RETURNING *`,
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
