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
import { CommandBus } from '@nestjs/cqrs';
import { ApiProperty, ApiPropertyOptional, ApiTags, ApiOkResponse } from '@nestjs/swagger';
import { IsIn, IsString, Length, Matches, IsOptional, IsUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { Current, Needs, Roles } from '../access/access';
import { ClinicPolicy } from '../access/clinic';
import { Actor, canReadChart, Chart, RuleViolation } from '../appointments/domain';
import { ChangeAppointment } from '../appointments/handlers';
import { visit } from '../db/appointments';
import { audit } from '../db/audit';
import { ChartRow } from '../db/schema';

class StartQuery {
  @ApiPropertyOptional({ format: 'uuid' }) @IsOptional() @IsUUID() arrivalId?: string;
}
class ChartView {
  @ApiProperty() notes!: string;
  @ApiProperty() prescription!: string;
  @ApiProperty({ type: [String] }) documents!: string[];
}
class Notes {
  @ApiProperty({ example: 'Synthetic encounter only' })
  @IsString()
  @Matches(/\S/)
  @Length(1, 2000)
  notes!: string;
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
  constructor(private readonly db: DataSource) {}
  async read(actor: Actor, id: string) {
    const appointment = await visit(this.db.manager, actor, id);
    if (!canReadChart(actor, appointment)) throw new ForbiddenException();
    const { chart } = await this.db
      .getRepository(ChartRow)
      .findOneByOrFail({ appointmentId: id, clinic: actor.clinic });
    await audit(this.db.manager, actor, 'chart.read', id);
    return chart;
  }
  async edit(actor: Actor, id: string, action: string, edit: (chart: Chart) => void) {
    return this.db.transaction(async (tx) => {
      // All writers use the visit lock, including completion, so late notes cannot slip in.
      const appt = await visit(tx, actor, id, true);
      if (!canReadChart(actor, appt)) throw new ForbiddenException();
      if (appt.status !== 'in_progress') throw new RuleViolation('transition');
      const key = { clinic: actor.clinic, appointmentId: id };
      const { chart } = await tx.findOneByOrFail(ChartRow, key);
      edit(chart);
      await tx.update(ChartRow, key, { chart });
      await audit(tx, actor, action, id);
      return chart;
    });
  }
}

@ApiTags('Consultations · synthetic only')
@Controller('appointments/:id')
export class ConsultationsController {
  constructor(
    private readonly charts: Charts,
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
      new ChangeAppointment(actor, { id, kind: 'started', arrivalId: query.arrivalId }),
    );
  }
  @Get('chart')
  @ApiOkResponse({ type: ChartView })
  chart(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.charts.read(actor, id);
  }
  @Post('notes')
  @Needs('consult')
  write(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string, @Body() body: Notes) {
    return this.charts.edit(actor, id, 'notes.write', (chart) => {
      chart.notes = body.notes;
    });
  }
  @Post('prescription')
  @Roles('patient')
  request(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.charts.edit(actor, id, 'prescription.request', (chart) => {
      if (chart.prescription !== 'none') throw new RuleViolation('transition');
      chart.prescription = 'pending';
    });
  }
  @Post('prescription/decision')
  @Needs('consult')
  decide(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Decision,
  ) {
    return this.charts.edit(actor, id, 'prescription.decide', (chart) => {
      if (chart.prescription !== 'pending') throw new RuleViolation('transition');
      chart.prescription = body.decision;
    });
  }
  @Post('documents')
  @Needs('consult')
  issue(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DocumentInput,
  ) {
    return this.charts.edit(actor, id, 'document.issue', (chart) => {
      if (chart.documents.includes(body.type)) throw new RuleViolation('transition');
      chart.documents.push(body.type);
    });
  }
  @Post('complete')
  @Needs('consult')
  complete(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.commands.execute(
      new ChangeAppointment(actor, { id, kind: 'completed', cents: this.policy.cents }),
    );
  }
}
