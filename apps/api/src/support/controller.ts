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
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiOkResponse, ApiNoContentResponse, ApiTags, ApiCookieAuth } from '@nestjs/swagger';
import { Current, Needs, Roles, SupportOnly } from '../access/access';
import type { Actor } from '../appointments/domain';
import {
  BookAppointment,
  RescheduleAppointment,
  CancelAppointment,
} from '../appointments/handlers';
import { CheckInVisit } from '../care/room';
import { RefundInvoice } from '../care/billing';
import {
  RequestInvoiceReview,
  ResolveInvoiceReview,
  RetryNotification,
  GetDeskSchedule,
  GetDeskPatient,
  GetDeskInvoices,
  GetDeskActivity,
  SearchDeskPatients,
} from './application';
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
@SupportOnly()
@Controller('support')
export class SupportController {
  constructor(
    private readonly queries: QueryBus,
    private readonly commands: CommandBus,
  ) {}
  @Get('day')
  @Roles('receptionist', 'admin')
  @ApiOkResponse({ type: DeskSchedule })
  day(@Current() actor: Actor, @Query() q: DeskDay) {
    return this.queries.execute(new GetDeskSchedule(actor, q.date));
  }
  @Post('patients/search')
  @HttpCode(200)
  @Roles('receptionist', 'admin')
  @ApiOkResponse({ type: [DeskMember] })
  patients(@Current() actor: Actor, @Body() body: PatientSearch) {
    return this.queries.execute(new SearchDeskPatients(actor, body.text));
  }
  @Get('patients/:id')
  @Roles('receptionist', 'admin')
  @ApiOkResponse({ type: DeskPatient })
  patient(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.execute(new GetDeskPatient(actor, id));
  }
  @Get('invoices')
  @Roles('receptionist', 'admin')
  @ApiOkResponse({ type: [DeskVisit] })
  billing(@Current() actor: Actor) {
    return this.queries.execute(new GetDeskInvoices(actor));
  }
  @Get('activity')
  @Roles('receptionist', 'admin')
  @ApiOkResponse({ type: [DeskAction] })
  activity(@Current() actor: Actor) {
    return this.queries.execute(new GetDeskActivity(actor));
  }
  @Post('book')
  @Needs('schedule')
  @HttpCode(204)
  @ApiNoContentResponse()
  async book(@Current() actor: Actor, @Body() body: DeskBooking) {
    await this.commands.execute(
      new BookAppointment(actor, {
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
      new RescheduleAppointment(actor, {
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
      new CancelAppointment(actor, {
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
    await this.commands.execute(new CheckInVisit(actor, id, body.expectedVersion));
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
    await this.commands.execute(new RequestInvoiceReview(actor, id, body.reason));
  }
  @Post('invoices/:id/resolve')
  @Needs('finance')
  @HttpCode(204)
  @ApiNoContentResponse()
  async resolve(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    await this.commands.execute(new ResolveInvoiceReview(actor, id));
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
    await this.commands.execute(new RefundInvoice(actor, id, body.reason));
  }
  @Post('messages/:id/retry')
  @Roles('receptionist', 'admin')
  @HttpCode(204)
  @ApiNoContentResponse()
  async retry(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    await this.commands.execute(new RetryNotification(actor, id));
  }
}
