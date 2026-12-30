import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Param,
  HttpCode,
  ParseUUIDPipe,
  BadRequestException,
} from '@nestjs/common';
import {
  CommandBus,
  CommandHandler,
  QueryBus,
  QueryHandler,
  type ICommandHandler,
  type IQueryHandler,
} from '@nestjs/cqrs';
import {
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiProperty as Field,
  ApiPropertyOptional,
} from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  Matches,
  Max,
  Min,
  Length,
  IsString,
  ValidateIf,
} from 'class-validator';
import { DataSource } from 'typeorm';
import { Current, SupportOnly } from '../access/access';
import { Requires } from '../access/authorization';
import { type Actor, RuleViolation } from '../appointments/domain';
import { audit } from '../db/audit';
import { RequestRefund, RequestRefundHandler } from './refunds';

class Month {
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @Matches(/^20\d\d-(0[1-9]|1[0-2])$/)
  month?: string;
}
class ServiceEdit {
  @Field() @Matches(/^[a-z0-9][a-z0-9-]{1,63}$/) id!: string;
  @Field() @IsString() @Length(2, 75) @Matches(/\S/) name!: string;
  @Field({ type: 'integer' }) @IsInt() @Min(50) @Max(1000000) cents!: number;
  @Field({ type: 'integer' }) @IsInt() @Min(0) revision!: number;
}
class RefundInput {
  @Field() @IsBoolean() retry!: boolean;
}
class FinancialReview {
  @Field() visit!: string;
  @Field() patient!: string;
  @Field() date!: string;
  @Field() reason!: string;
  @Field() state!: string;
  @Field() cents!: number;
}
class MonthlyReport {
  @Field() month!: string;
  @Field() slots!: number;
  @Field() booked!: number;
  @Field() attended!: number;
  @Field() cancelled!: number;
  @Field() collected!: number;
  @Field() outstanding!: number;
  @Field() refunded!: number;
}
class PracticeBoard {
  @Field({ type: [ServiceEdit] }) services!: ServiceEdit[];
  @Field({ type: [FinancialReview] }) reviews!: FinancialReview[];
  @Field() report!: MonthlyReport;
}
class GetPractice {
  constructor(
    readonly actor: Actor,
    readonly month?: string,
  ) {}
}
@QueryHandler(GetPractice)
class GetPracticeHandler implements IQueryHandler<GetPractice> {
  constructor(private readonly db: DataSource) {}
  execute({ actor, month }: GetPractice) {
    return this.db.transaction('REPEATABLE READ', async (tx) => {
      const services = await tx.query<ServiceEdit[]>(
        `SELECT s.id,s.name,s.fee_cents AS cents,COALESCE(MAX(e.revision),0) AS revision
 FROM healthcare_services s LEFT JOIN service_edits e ON s.clinic=e.clinic AND s.id=e.service WHERE s.clinic=$1 AND s.active GROUP BY s.clinic,s.id ORDER BY s.name`,
        [actor.clinic],
      );
      const reviews = await tx.query<FinancialReview[]>(
        `SELECT i.appointment_id AS visit,i.cents,i.review_reason AS reason,m.name AS patient,a."startsAt" AS date,COALESCE(o.state,'review') AS state
 FROM invoices i JOIN appointments a ON a.id=i.appointment_id AND a.clinic=i.clinic JOIN members m ON m.clinic=a.clinic AND m.id=a."patientId"
 LEFT JOIN refund_orders o ON o.clinic=i.clinic AND o.visit=i.appointment_id WHERE i.clinic=$1 AND i.stripe_payment IS NOT NULL
 AND i.status='paid' AND i.review_reason IS NOT NULL AND i.reviewed_at IS NULL ORDER BY a."startsAt"`,
        [actor.clinic],
      );
      const [report] = await tx.query<MonthlyReport[]>(
        `WITH period AS (SELECT COALESCE(($2::text||'-01')::date,date_trunc('month',now() AT TIME ZONE 'Australia/Sydney')::date) AS first),
 bounds AS (SELECT first,first::timestamp AT TIME ZONE 'Australia/Sydney' AS lo,(first+interval '1 month') AT TIME ZONE 'Australia/Sydney' AS hi FROM period),
 visits AS (SELECT a.* FROM appointments a,bounds WHERE a.clinic=$1 AND a."startsAt">=lo AND a."startsAt"<hi)
 SELECT (SELECT to_char(first,'YYYY-MM') FROM bounds) AS month,
 (SELECT count(*)::int FROM slots,bounds WHERE clinic=$1 AND published AND "startsAt">=lo AND "startsAt"<hi) AS slots,
 count(*) FILTER (WHERE a.status<>'cancelled')::int AS booked,count(*) FILTER (WHERE a.status='completed')::int AS attended,
 count(*) FILTER (WHERE a.status='cancelled')::int AS cancelled,
 COALESCE(sum(i.cents) FILTER (WHERE i.status='paid'),0)::float8 AS collected,
 COALESCE(sum(i.cents) FILTER (WHERE i.status='pending'),0)::float8 AS outstanding,
 COALESCE(sum(i.cents) FILTER (WHERE i.status='refunded'),0)::float8 AS refunded
 FROM visits a LEFT JOIN invoices i ON i.appointment_id=a.id AND i.clinic=a.clinic`,
        [actor.clinic, month],
      );
      return { services, reviews, report };
    });
  }
}
class EditService {
  constructor(
    readonly actor: Actor,
    readonly input: ServiceEdit,
  ) {}
}
@CommandHandler(EditService)
class EditServiceHandler implements ICommandHandler<EditService> {
  constructor(private readonly db: DataSource) {}
  async execute({ actor: a, input: i }: EditService) {
    const name = i.name.trim();
    if (name.length < 2 || /[\r\n\0]/.test(name)) throw new BadRequestException();
    await this.db.transaction(async (tx) => {
      await tx.query(
        'SELECT id FROM healthcare_services WHERE clinic=$1 ORDER BY id FOR UPDATE',
        [a.clinic],
      );
      const [service] = await tx.query(
        'SELECT id FROM healthcare_services WHERE clinic=$1 AND id=$2 AND active FOR UPDATE',
        [a.clinic, i.id],
      );
      const [{ revision }] = await tx.query(
        'SELECT COALESCE(MAX(revision),0) AS revision FROM service_edits WHERE clinic=$1 AND service=$2',
        [a.clinic, i.id],
      );
      if (!service || i.revision !== revision) throw new RuleViolation('stale');
      if (
        (
          await tx.query(
            'SELECT 1 FROM healthcare_services WHERE clinic=$1 AND id<>$2 AND lower(name)=lower($3)',
            [a.clinic, i.id, name],
          )
        ).length
      )
        throw new RuleViolation('transition');
      await tx.query(
        'UPDATE healthcare_services SET name=$3,fee_cents=$4 WHERE clinic=$1 AND id=$2',
        [a.clinic, i.id, name, i.cents],
      );
      await tx.query(
        'INSERT INTO service_edits(clinic,service,actor,revision,name,cents) VALUES($1,$2,$3,$4,$5,$6)',
        [a.clinic, i.id, a.id, revision + 1, name, i.cents],
      );
      await audit(tx, a, 'service.revised', a.id);
    });
  }
}
@ApiTags('Support')
@ApiCookieAuth('supportCookie')
@SupportOnly()
@Controller('support/practice')
export class PracticeController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get()
  @Requires('staff.read')
  @ApiOkResponse({ type: PracticeBoard })
  practice(@Current() a: Actor, @Query() q: Month) {
    return this.queries.execute(new GetPractice(a, q.month));
  }
  @Post('service')
  @Requires('staff.manage')
  @HttpCode(204)
  @ApiNoContentResponse()
  async edit(@Current() a: Actor, @Body() i: ServiceEdit) {
    await this.commands.execute(new EditService(a, i));
  }
  @Post('refund/:id')
  @Requires('invoice.refund')
  @HttpCode(204)
  @ApiNoContentResponse()
  async refund(
    @Current() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() i: RefundInput,
  ) {
    await this.commands.execute(new RequestRefund(a, id, i.retry));
  }
}
export const practiceHandlers = [GetPracticeHandler, EditServiceHandler, RequestRefundHandler];
