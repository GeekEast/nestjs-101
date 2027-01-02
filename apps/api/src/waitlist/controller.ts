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
import type { Actor } from '../appointments/domain';
import { BookAppointment } from '../appointments/handlers';
import { conditions } from '../appointments/conditions';
import { Page } from '../dto';
import { GetQueue, JoinWaitlist, LeaveWaitlist } from './application';
import { AcceptInput, DecisionInput, Preferences, WaitlistBoard } from './views';

export { waitlistHandlers } from './application';
@ApiTags('Scheduling')
@Controller('waitlist')
export class WaitlistController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get()
  @Roles('patient')
  @ApiOkResponse({ type: WaitlistBoard })
  current(@Current() actor: Actor) {
    return this.queries.execute(new GetQueue(actor, { limit: 1, offset: 0 }));
  }
  @Post()
  @Roles('patient')
  @HttpCode(204)
  @ApiNoContentResponse()
  join(@Current() actor: Actor, @Body() body: Preferences) {
    return this.commands.execute(new JoinWaitlist(actor, body));
  }
  @Post(':id/leave')
  @Roles('patient')
  @HttpCode(204)
  @ApiNoContentResponse()
  leave(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecisionInput,
  ) {
    return this.commands.execute(new LeaveWaitlist(actor, id, body.state));
  }
  @Post(':id/accept')
  @Roles('patient')
  @ApiHeader({ name: 'idempotency-key', required: false })
  @HttpCode(204)
  @ApiNoContentResponse()
  async accept(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AcceptInput,
    @Headers('idempotency-key') key?: string,
  ) {
    await this.commands.execute(
      new BookAppointment(actor, {
        patientId: actor.id,
        slotId: body.slotId,
        optionId: body.optionId,
        quote: body.quote,
        offerId: id,
        ...conditions(key),
      }),
    );
  }
}

@ApiTags('Support')
@ApiCookieAuth('supportCookie')
@SupportOnly()
@Controller('support/waitlist')
export class DeskWaitlistController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get()
  @Requires('schedule.read')
  @ApiOkResponse({ type: WaitlistBoard })
  list(@Current() actor: Actor, @Query() page: Page) {
    return this.queries.execute(new GetQueue(actor, page));
  }
  @Post(':id/remove')
  @Requires('appointment.cancel.on_behalf')
  @HttpCode(204)
  @ApiNoContentResponse()
  remove(
    @Current() actor: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: DecisionInput,
  ) {
    return this.commands.execute(new LeaveWaitlist(actor, id, body.state));
  }
}
