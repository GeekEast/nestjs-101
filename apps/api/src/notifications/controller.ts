import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOkResponse, ApiTags, ApiNoContentResponse } from '@nestjs/swagger';
import { Current, Roles } from '../access/access';
import type { Actor } from '../appointments/domain';
import { Page } from '../dto';
import { NotificationPreferences, NotificationFeed, PatientInbox } from './views';
import {
  GetNotificationFeed,
  MarkNotificationRead,
  MarkAllNotificationsRead,
  SaveNotificationPreferences,
} from './application';
@ApiTags('Notifications')
@Controller('notifications')
export class NotificationController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get()
  @Roles('patient')
  @ApiOkResponse({ type: NotificationFeed })
  async list(@Current() actor: Actor, @Query() page: Page): Promise<NotificationFeed> {
    return this.queries.execute(new GetNotificationFeed(actor, page));
  }
  @Get('inbox')
  @Roles('patient')
  @ApiOkResponse({ type: PatientInbox })
  inbox(@Current() actor: Actor, @Query() page: Page) {
    return this.queries.execute(new GetNotificationFeed(actor, page, true));
  }
  @Put('preferences')
  @Roles('patient')
  @ApiOkResponse({ type: NotificationPreferences })
  async save(@Current() actor: Actor, @Body() input: NotificationPreferences) {
    return this.commands.execute(new SaveNotificationPreferences(actor, input));
  }
  @Post(':id/read')
  @Roles('patient')
  @HttpCode(204)
  @ApiNoContentResponse()
  async read(@Current() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.commands.execute(new MarkNotificationRead(actor, id));
  }
  @Post('read')
  @Roles('patient')
  @HttpCode(204)
  @ApiNoContentResponse()
  async readAll(@Current() actor: Actor) {
    return this.commands.execute(new MarkAllNotificationsRead(actor));
  }
}
