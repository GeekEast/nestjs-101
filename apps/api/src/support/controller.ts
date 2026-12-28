import {
  Body,
  Controller,
  Get,
  Post,
  Param,
  ParseUUIDPipe,
  Query,
  HttpCode,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiOkResponse,
  ApiNoContentResponse,
  ApiTags,
  ApiCookieAuth,
  ApiHeader,
} from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { Current, Needs, Roles, SupportOnly } from '../access/access';
import type { Actor } from '../appointments/domain';
import { ChangeAppointment } from '../appointments/handlers';
import { ConsultationRoom } from '../care/room';
import { changeSimulation } from '../care/billing';
import { SupportDesk } from './desk';
import {
  DeskSchedule,
  DeskDay,
  DeskMember,
  DeskPatient,
  DeskVisit,
  DeskAction,
  PatientSearch,
  DeskBooking,
  DeskVersion,
  DeskMove,
  DeskCancel,
  DeskReview,
  DeskRefund,
} from './views';

@ApiTags('Support')
@ApiCookieAuth('supportCookie')
@ApiHeader({ name: 'x-careflow-portal', required: true, enum: ['support'] })
@SupportOnly()
@Controller('support')
export class SupportController {
  constructor(
    private readonly desk: SupportDesk,
    private readonly commands: CommandBus,
    private readonly room: ConsultationRoom,
    private readonly db: DataSource,
  ) {}
  @Get('day')
  @Roles('receptionist', 'admin')
  @ApiOkResponse({ type: DeskSchedule })
  day(@Current() actor: Actor, @Query() q: DeskDay) {
    return this.desk.day(actor, q.date);
  }
  @Post('patients/search')
  @HttpCode(200)
  @Roles('receptionist', 'admin')
  @ApiOkResponse({ type: [DeskMember] })
  patients(@Current() actor: Actor, @Body() body: PatientSearch) {
    return this.desk.search(actor, body.text);
  }
  @Get('patients/:id')
  @Roles('receptionist', 'admin')
  @ApiOkResponse({ type: DeskPatient })
  patient(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.desk.patient(actor, id);
  }
  @Get('invoices')
  @Roles('receptionist', 'admin')
  @ApiOkResponse({ type: [DeskVisit] })
  billing(@Current() actor: Actor) {
    return this.desk.billing(actor);
  }
  @Get('activity')
  @Roles('receptionist', 'admin')
  @ApiOkResponse({ type: [DeskAction] })
  activity(@Current() actor: Actor) {
    return this.desk.activity(actor);
  }
  @Post('book')
  @Needs('schedule')
  @HttpCode(204)
  @ApiNoContentResponse()
  async book(@Current() actor: Actor, @Body() body: DeskBooking) {
    await this.commands.execute(
      new ChangeAppointment(actor, {
        kind: 'booked',
        slotId: body.slotId,
        patientId: body.patientId,
        optionId: body.optionId,
        quote: body.quote,
      }),
    );
  }
  @Post('visits/:id/move')
  @Needs('schedule')
  @HttpCode(204)
  @ApiNoContentResponse()
  async move(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DeskMove,
  ) {
    await this.commands.execute(
      new ChangeAppointment(actor, {
        kind: 'rescheduled',
        id,
        slotId: body.slotId,
        expectedVersion: body.expectedVersion,
        reason: body.reason,
      }),
    );
  }
  @Post('visits/:id/cancel')
  @Needs('schedule')
  @HttpCode(204)
  @ApiNoContentResponse()
  async cancel(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DeskCancel,
  ) {
    await this.commands.execute(
      new ChangeAppointment(actor, {
        kind: 'cancelled',
        id,
        expectedVersion: body.expectedVersion,
        reason: body.reason,
      }),
    );
  }
  @Post('visits/:id/check-in')
  @Needs('schedule')
  @HttpCode(204)
  @ApiNoContentResponse()
  async arrive(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DeskVersion,
  ) {
    await this.room.change(actor, id, {
      kind: 'check-in',
      expectedVersion: body.expectedVersion,
    });
  }
  @Post('invoices/:id/review')
  @Roles('receptionist', 'admin')
  @HttpCode(204)
  @ApiNoContentResponse()
  async requestReview(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DeskReview,
  ) {
    await this.desk.review(actor, id, body.reason);
  }
  @Post('invoices/:id/resolve')
  @Needs('finance')
  @HttpCode(204)
  @ApiNoContentResponse()
  async resolve(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    await this.desk.review(actor, id);
  }
  @Post('invoices/:id/refund')
  @Needs('finance')
  @HttpCode(204)
  @ApiNoContentResponse()
  async refund(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DeskRefund,
  ) {
    await changeSimulation(this.db, actor, id, undefined, body.reason);
  }
  @Post('messages/:id/retry')
  @Roles('receptionist', 'admin')
  @HttpCode(204)
  @ApiNoContentResponse()
  async retry(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    await this.desk.retry(actor, id);
  }
}
