import { ReturnPlan } from '../follow-ups/views';
import { Authorization } from '../access/authorization';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  CommandBus,
  Command,
  CommandHandler,
  ICommandHandler,
  Query as ReadQuery,
  QueryHandler,
  IQueryHandler,
  QueryBus,
} from '@nestjs/cqrs';
import {
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
  ApiOkResponse,
  ApiCreatedResponse,
} from '@nestjs/swagger';
import {
  IsIn,
  IsString,
  Length,
  Matches,
  IsOptional,
  IsUUID,
  IsInt,
  Min,
  Max,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { DataSource } from 'typeorm';
import { Current, Needs, Roles } from '../access/access';
import { ClinicPolicy } from '../access/clinic';
import {
  Actor,
  Chart,
  RuleViolation,
  chartFor,
  checkRevision,
  prescriptionStates,
} from '../appointments/domain';
import { StartConsultation, CompleteConsultation } from '../appointments/handlers';
import { visit } from '../db/appointments';
import { audit } from '../db/audit';
import { SubmittedIntake } from './intake';
import { ChartRow } from '../db/schema';

class StartQuery {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() arrivalId?: string;
}
class ChartView {
  @ApiPropertyOptional() intake?: SubmittedIntake;
  @ApiProperty({ description: 'Internal notes. Always empty for patient callers.' })
  notes!: string;
  @ApiPropertyOptional() summary?: string;
  @ApiPropertyOptional() followUp?: string;
  @ApiPropertyOptional({ type: 'integer' }) revision?: number;
  @ApiProperty({ enum: [...prescriptionStates] }) prescription!: Chart['prescription'];
  @ApiProperty({ type: [String] }) documents!: string[];
}
class Review {
  @ApiPropertyOptional({
    type: 'integer',
    minimum: 0,
    description: 'Required after the first versioned save.',
  })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) =>
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
  )
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  expectedRevision?: number;
}
class Notes extends Review {
  @ApiProperty({ example: 'Synthetic encounter only' })
  @IsString()
  @Matches(/\S/)
  @Length(1, 20000)
  notes!: string;
  @ApiPropertyOptional({ maxLength: 2000 })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Length(0, 2000)
  summary?: string;
  @ApiPropertyOptional({ maxLength: 1000 })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @Length(0, 1000)
  followUp?: string;
}
class Decision {
  @ApiProperty({ enum: ['approved', 'declined'] }) @IsIn(['approved', 'declined']) decision!:
    'approved' | 'declined';
}
class DocumentInput {
  @ApiProperty({ enum: ['certificate', 'referral', 'pathology'] })
  @IsIn(['certificate', 'referral', 'pathology'])
  type!: Chart['documents'][number];
}

@Injectable()
export class Charts {
  constructor(
    private readonly db: DataSource,
    private readonly authorization: Authorization,
  ) {}
  async read(actor: Actor, id: string) {
    const appointment = await visit(this.db.manager, actor, id);
    if (!this.authorization.check(actor, { permission: 'chart.read', visit: appointment }))
      throw new ForbiddenException();
    const [{ chart, submitted }]: { chart: Chart; submitted: SubmittedIntake | null }[] =
      await this.db.query(
        `SELECT chart, intake->'submitted' AS submitted FROM charts WHERE clinic=$1 AND "appointmentId"=$2`,
        [actor.clinic, id],
      );
    await audit(this.db.manager, actor, 'chart.read', id);
    return {
      ...chartFor(actor, appointment, chart),
      ...(submitted && appointment.status !== 'cancelled' ? { intake: submitted } : {}),
    };
  }
  async edit(actor: Actor, id: string, action: string, edit: (chart: Chart) => void) {
    return this.db.transaction(async (tx) => {
      // All writers use the visit lock, including completion, so late notes cannot slip in.
      const appt = await visit(tx, actor, id, true);
      if (!this.authorization.check(actor, { permission: 'chart.read', visit: appt }))
        throw new ForbiddenException();
      if (appt.status !== 'in_progress') throw new RuleViolation('transition');
      const key = { clinic: actor.clinic, appointmentId: id };
      const { chart } = await tx.findOneByOrFail(ChartRow, key);
      edit(chart);
      await tx.update(ChartRow, key, { chart });
      await audit(tx, actor, action, id);
      return chartFor(actor, appt, chart);
    });
  }
}

@ApiTags('Consultations · synthetic only')
@Controller('appointments/:id')
export class ConsultationsController {
  constructor(
    private readonly queries: QueryBus,
    private readonly commands: CommandBus,
    private readonly policy: ClinicPolicy,
  ) {}
  @Post('start')
  @Needs('consult')
  start(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: StartQuery,
  ) {
    return this.commands.execute(
      new StartConsultation(actor, { id, arrivalId: query.arrivalId }),
    );
  }
  @Get('chart')
  @ApiOkResponse({ type: ChartView })
  chart(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.execute(new GetConsultationChart(actor, id));
  }
  @Post('notes')
  @ApiCreatedResponse({ type: ChartView })
  @Needs('consult')
  write(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() body: Notes) {
    return this.commands.execute(new SaveConsultationNotes(actor, id, body));
  }
  @Post('prescription')
  @ApiCreatedResponse({ type: ChartView })
  @Roles('patient')
  request(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.commands.execute(new RequestPrescription(actor, id));
  }
  @Post('prescription/decision')
  @ApiCreatedResponse({ type: ChartView })
  @Roles('practitioner')
  @Needs('consult')
  decide(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Decision,
  ) {
    return this.commands.execute(new DecidePrescription(actor, id, body));
  }
  @Post('documents')
  @Needs('consult')
  issue(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DocumentInput,
  ) {
    return this.commands.execute(new IssueDocument(actor, id, body));
  }
  @Post('complete-with-follow-up')
  @Roles('practitioner')
  @Needs('consult')
  completeWithFollowUp(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Review,
    @Body() plan: ReturnPlan,
  ) {
    return this.commands.execute(
      new CompleteConsultation(actor, {
        id,
        cents: this.policy.cents,
        expectedRevision: query.expectedRevision,
        plan,
      }),
    );
  }
  @Post('complete')
  @Needs('consult')
  complete(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Review,
  ) {
    return this.commands.execute(
      new CompleteConsultation(actor, {
        id,
        cents: this.policy.cents,
        expectedRevision: query.expectedRevision,
      }),
    );
  }
}

export class SaveConsultationNotes extends Command<Chart> {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly body: Notes,
  ) {
    super();
  }
}
@CommandHandler(SaveConsultationNotes)
export class SaveConsultationNotesHandler implements ICommandHandler<SaveConsultationNotes> {
  constructor(private readonly charts: Charts) {}
  execute({ actor, id, body }: SaveConsultationNotes) {
    return this.charts.edit(actor, id, 'notes.write', (chart) => {
      checkRevision(chart, body.expectedRevision);
      chart.notes = body.notes;
      // Keep notes-only lab clients compatible until a summary draft exists.
      if (
        body.expectedRevision !== undefined ||
        body.summary !== undefined ||
        body.followUp !== undefined
      ) {
        chart.summary = body.summary ?? '';
        chart.followUp = body.followUp ?? '';
        chart.revision = (chart.revision ?? 0) + 1;
      }
    });
  }
}

export class RequestPrescription extends Command<Chart> {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {
    super();
  }
}
@CommandHandler(RequestPrescription)
export class RequestPrescriptionHandler implements ICommandHandler<RequestPrescription> {
  constructor(private readonly charts: Charts) {}
  execute({ actor, id }: RequestPrescription) {
    return this.charts.edit(actor, id, 'prescription.request', (chart) => {
      if (chart.prescription !== 'none') throw new RuleViolation('transition');
      chart.prescription = 'pending';
    });
  }
}

export class DecidePrescription extends Command<Chart> {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly body: Decision,
  ) {
    super();
  }
}
@CommandHandler(DecidePrescription)
export class DecidePrescriptionHandler implements ICommandHandler<DecidePrescription> {
  constructor(private readonly charts: Charts) {}
  execute({ actor, id, body }: DecidePrescription) {
    return this.charts.edit(actor, id, 'prescription.decide', (chart) => {
      if (chart.prescription !== 'pending') throw new RuleViolation('transition');
      chart.prescription = body.decision;
    });
  }
}

export class IssueDocument extends Command<Chart> {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly body: DocumentInput,
  ) {
    super();
  }
}
@CommandHandler(IssueDocument)
export class IssueDocumentHandler implements ICommandHandler<IssueDocument> {
  constructor(private readonly charts: Charts) {}
  execute({ actor, id, body }: IssueDocument) {
    return this.charts.edit(actor, id, 'document.issue', (chart) => {
      if (chart.documents.includes(body.type)) throw new RuleViolation('transition');
      chart.documents.push(body.type);
    });
  }
}
export class GetConsultationChart extends ReadQuery<ChartView> {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {
    super();
  }
}
@QueryHandler(GetConsultationChart)
class GetConsultationChartHandler implements IQueryHandler<GetConsultationChart> {
  constructor(private readonly charts: Charts) {}
  execute({ actor, id }: GetConsultationChart) {
    return this.charts.read(actor, id);
  }
}
export const chartHandlers = [
  GetConsultationChartHandler,
  SaveConsultationNotesHandler,
  RequestPrescriptionHandler,
  DecidePrescriptionHandler,
  IssueDocumentHandler,
];
