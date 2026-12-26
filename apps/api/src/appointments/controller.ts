import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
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
import { Actor } from './domain';
import { AppointmentHistory, ChangeAppointment } from './handlers';
import { Appointments } from './port';
import { TermsView } from '../terms-view';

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
  @Post()
  @Needs('schedule')
  @ApiConflictResponse({ description: 'Practitioner or patient already booked' })
  @ApiCreatedResponse({ type: AppointmentView })
  book(@Current() actor: Actor, @Body() body: BookInput) {
    return this.commands.execute(
      new ChangeAppointment(actor, {
        kind: 'booked',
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
  @ApiOkResponse({ type: HistoryView })
  @Get(':id')
  history(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.execute(new AppointmentHistory(actor, id));
  }
  @Post(':id/reschedule')
  @ApiConflictResponse({ description: 'Appointment changed or the new time is unavailable' })
  @ApiCreatedResponse({ type: AppointmentView })
  @Needs('schedule')
  move(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: RescheduleInput,
  ) {
    return this.commands.execute(
      new ChangeAppointment(actor, {
        kind: 'rescheduled',
        id,
        slotId: body.slotId,
        expectedVersion: body.expectedVersion,
      }),
    );
  }
  @Post(':id/cancel')
  @ApiCreatedResponse({ type: AppointmentView })
  @Needs('schedule')
  cancel(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.commands.execute(new ChangeAppointment(actor, { kind: 'cancelled', id }));
  }
}
