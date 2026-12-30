import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiCookieAuth,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Current, Roles, SupportOnly } from '../access/access';
import { Requires } from '../access/authorization';
import { conditions } from '../appointments/conditions';
import type { Actor } from '../appointments/domain';
import { BookAppointment } from '../appointments/handlers';
import { FollowUpTimes, ListFollowUps, UpdateFollowUp } from './application';
import {
  FollowUpBooking,
  FollowUpChange,
  FollowUpOpening,
  FollowUpView,
  OpeningWeek,
} from './views';

function booking(actor: Actor, source: string, body: FollowUpBooking, key?: string) {
  const { patientId, slotId, optionId, quote, revision, acceptOutside } = body;
  return new BookAppointment(actor, {
    patientId,
    slotId,
    optionId,
    quote,
    ...conditions(key),
    followUp: { source, revision, acceptOutside },
  });
}
const keyHeader = () => ApiHeader({ name: 'idempotency-key', required: false });
@ApiTags('Follow-ups')
@Controller('follow-ups')
export class FollowUpController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get()
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: [FollowUpView] })
  list(@Current() actor: Actor) {
    return this.queries.execute(new ListFollowUps(actor));
  }
  @Get(':id/times')
  @Roles('patient')
  @ApiOkResponse({ type: [FollowUpOpening] })
  times(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() week: OpeningWeek,
  ) {
    return this.queries.execute(new FollowUpTimes(actor, id, week.from));
  }
  @Post(':id')
  @Roles('patient', 'practitioner')
  @HttpCode(204)
  @ApiNoContentResponse()
  async change(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: FollowUpChange,
  ) {
    await this.commands.execute(new UpdateFollowUp(actor, id, input));
  }
  @Post(':id/book')
  @Roles('patient')
  @keyHeader()
  @HttpCode(204)
  @ApiNoContentResponse()
  async book(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: FollowUpBooking,
    @Headers('idempotency-key') key?: string,
  ) {
    await this.commands.execute(booking(actor, id, body, key));
  }
}

@ApiTags('Support')
@ApiCookieAuth('supportCookie')
@SupportOnly()
@Controller('support/follow-ups')
export class RecallController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get()
  @Requires('schedule.read')
  @ApiOkResponse({ type: [FollowUpView] })
  list(@Current() actor: Actor) {
    return this.queries.execute(new ListFollowUps(actor));
  }
  @Get(':id/times')
  @Requires('schedule.read')
  @ApiOkResponse({ type: [FollowUpOpening] })
  times(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() week: OpeningWeek,
  ) {
    return this.queries.execute(new FollowUpTimes(actor, id, week.from));
  }
  @Post(':id')
  @Requires('appointment.create.on_behalf')
  @HttpCode(204)
  @ApiNoContentResponse()
  async change(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: FollowUpChange,
  ) {
    await this.commands.execute(new UpdateFollowUp(actor, id, input));
  }
  @Post(':id/book')
  @Requires('appointment.create.on_behalf')
  @keyHeader()
  @HttpCode(204)
  @ApiNoContentResponse()
  async book(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: FollowUpBooking,
    @Headers('idempotency-key') key?: string,
  ) {
    await this.commands.execute(booking(actor, id, body, key));
  }
}
