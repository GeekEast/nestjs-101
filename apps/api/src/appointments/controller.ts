import {
  Body,
  Headers,
  Res,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiHeader,
  ApiPreconditionFailedResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Current, Needs } from '../access/access';
import { AppointmentFilter, BookingRef, BookInput, RescheduleInput } from '../dto';
import { kinds } from '@careflow/contracts';
import type { Response } from 'express';
import { conditions, tag } from './conditions';
import { Actor, Appointment } from './domain';
import { AppointmentHistory, ChangeAppointment } from './handlers';
import { Appointments } from './port';
import { TermsView } from '../terms-view';

const keyHeader = () =>
  ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'One authenticated intent for 24 hours. Mismatched reuse returns 409.',
    schema: { type: 'string', pattern: '^[A-Za-z0-9._:-]{1,128}$' },
  });
const matchHeader = () =>
  ApiHeader({
    name: 'If-Match',
    required: false,
    description: 'Reviewed appointment ETag. Stale versions return 412.',
  });

const versionHeaders = {
  ETag: { description: 'Scheduling version', schema: { type: 'string' } },
};

class AppointmentView extends BookingRef {
  @ApiPropertyOptional() terms?: TermsView;
  @ApiPropertyOptional({ enum: ['draft', 'submitted'] }) intakeStatus?: 'draft' | 'submitted';
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() clinic!: string;
  @ApiProperty({ format: 'uuid' }) doctorId!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty() version!: number;
  @ApiProperty({ enum: ['scheduled', 'cancelled', 'in_progress', 'completed'] })
  status!: string;
}
class EventView extends BookingRef {
  @ApiPropertyOptional({ enum: [2], type: 'integer' }) schemaVersion?: 2;
  @ApiPropertyOptional() terms?: TermsView;
  @ApiProperty() clinic!: string;
  @ApiProperty({ format: 'uuid' }) appointmentId!: string;
  @ApiProperty({ format: 'uuid' }) eventId!: string;
  @ApiProperty({ format: 'uuid' }) doctorId!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty() at!: Date;
  @ApiProperty() version!: number;
  @ApiProperty({ enum: [...kinds] }) kind!: string;
}
class HistoryView {
  @ApiProperty() state!: AppointmentView;
  @ApiProperty({ type: [EventView] }) events!: EventView[];
}

@ApiTags('Scheduling')
@Controller('appointments')
export class AppointmentsController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
    private readonly appointments: Appointments,
  ) {}
  private async commit(res: Response, command: ChangeAppointment) {
    const row: Appointment = await this.commands.execute(command);
    res.set('ETag', tag(row));
    return row;
  }
  @keyHeader()
  @Post()
  @Needs('schedule')
  @ApiConflictResponse({ description: 'Practitioner or patient already booked' })
  @ApiCreatedResponse({ type: AppointmentView, headers: versionHeaders })
  book(
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
    @Current() actor: Actor,
    @Body() body: BookInput,
  ) {
    return this.commit(
      res,
      new ChangeAppointment(actor, {
        kind: 'booked',
        ...conditions(key),
        patientId: body.patientId,
        optionId: body.optionId,
        quote: body.quote,
        slotId: body.slotId,
      }),
    );
  }
  @ApiOkResponse({ type: [AppointmentView] })
  @Get()
  list(@Current() actor: Actor, @Query() filter: AppointmentFilter) {
    return this.appointments.list(actor, filter);
  }
  @ApiOkResponse({ type: HistoryView, headers: versionHeaders })
  @Get(':id')
  async history(
    @Res({ passthrough: true }) res: Response,
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const history = await this.queries.execute(new AppointmentHistory(actor, id));
    res.set('ETag', tag(history.state));
    return history;
  }
  @keyHeader()
  @matchHeader()
  @ApiPreconditionFailedResponse({ description: 'The appointment changed' })
  @Post(':id/reschedule')
  @ApiConflictResponse({ description: 'Appointment changed or the new time is unavailable' })
  @ApiCreatedResponse({ type: AppointmentView, headers: versionHeaders })
  @Needs('schedule')
  move(
    @Headers('idempotency-key') key: string | undefined,
    @Headers('if-match') match: string | undefined,
    @Res({ passthrough: true }) res: Response,
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RescheduleInput,
  ) {
    return this.commit(
      res,
      new ChangeAppointment(actor, {
        kind: 'rescheduled',
        ...conditions(key, match),
        id,
        slotId: body.slotId,
        expectedVersion: body.expectedVersion,
      }),
    );
  }
  @keyHeader()
  @matchHeader()
  @ApiPreconditionFailedResponse({ description: 'The appointment changed' })
  @Post(':id/cancel')
  @ApiCreatedResponse({ type: AppointmentView, headers: versionHeaders })
  @Needs('schedule')
  cancel(
    @Headers('idempotency-key') key: string | undefined,
    @Headers('if-match') match: string | undefined,
    @Res({ passthrough: true }) res: Response,
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.commit(
      res,
      new ChangeAppointment(actor, { kind: 'cancelled', id, ...conditions(key, match) }),
    );
  }
}
