import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Param,
  ParseUUIDPipe,
  HttpCode,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiTags, ApiOkResponse, ApiNoContentResponse, ApiCookieAuth } from '@nestjs/swagger';
import { Current, Roles, SupportOnly } from '../access/access';
import { Requires } from '../access/authorization';
import type { Actor } from '../appointments/domain';
import { ReadActions, RouteItem } from './safety';
import { ActionBoard, ActionPage, CareRouting } from './safety-model';
import { ReadCare, ReadEntries, OpenItem, ChangeItem } from './application';
import { CareBoard, CareSearch, CareChange, HistoryPage, Entry, NewItem } from './model';

@ApiTags('Continuity')
@Controller('continuity')
export class ContinuityController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get('actions/board')
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: ActionBoard })
  actions(@Current() a: Actor, @Query() page: ActionPage) {
    return this.queries.execute(new ReadActions(a, page.offset));
  }
  @Post('actions/:id')
  @Roles('practitioner')
  @HttpCode(204)
  @ApiNoContentResponse()
  async route(
    @Current() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: CareRouting,
  ) {
    await this.commands.execute(new RouteItem(a, id, input));
  }
  @Get()
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: CareBoard })
  board(@Current() a: Actor) {
    return this.queries.execute(new ReadCare(a));
  }
  @Post('board/search')
  @Roles('patient', 'practitioner')
  @HttpCode(200)
  @ApiOkResponse({ type: CareBoard })
  search(@Current() a: Actor, @Body() query: CareSearch) {
    return this.queries.execute(new ReadCare(a, query));
  }
  @Get(':id')
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: [Entry] })
  entries(
    @Current() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() page: HistoryPage,
  ) {
    return this.queries.execute(new ReadEntries(a, id, page));
  }
  @Post()
  @Roles('patient', 'practitioner')
  @HttpCode(204)
  @ApiNoContentResponse()
  async create(@Current() a: Actor, @Body() item: NewItem) {
    await this.commands.execute(new OpenItem(a, item));
  }
  @Post(':id')
  @Roles('patient', 'practitioner')
  @HttpCode(204)
  @ApiNoContentResponse()
  async change(
    @Current() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: CareChange,
  ) {
    await this.commands.execute(new ChangeItem(a, id, input));
  }
}
@ApiTags('Support')
@ApiCookieAuth('supportCookie')
@SupportOnly()
@Controller('support/continuity')
export class ReceptionController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get('actions/board')
  @Requires('staff.read')
  @ApiOkResponse({ type: ActionBoard })
  actions(@Current() a: Actor, @Query() page: ActionPage) {
    return this.queries.execute(new ReadActions(a, page.offset));
  }
  @Post('actions/:id')
  @Requires('staff.manage')
  @HttpCode(204)
  @ApiNoContentResponse()
  async route(
    @Current() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: CareRouting,
  ) {
    await this.commands.execute(new RouteItem(a, id, input));
  }
  @Get()
  @Requires('schedule.read')
  @ApiOkResponse({ type: CareBoard })
  board(@Current() a: Actor) {
    return this.queries.execute(new ReadCare(a));
  }
  @Post('board/search')
  @Requires('schedule.read')
  @HttpCode(200)
  @ApiOkResponse({ type: CareBoard })
  search(@Current() a: Actor, @Body() query: CareSearch) {
    return this.queries.execute(new ReadCare(a, query));
  }
  @Get(':id')
  @Requires('schedule.read')
  @ApiOkResponse({ type: [Entry] })
  entries(
    @Current() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() page: HistoryPage,
  ) {
    return this.queries.execute(new ReadEntries(a, id, page));
  }
  @Post(':id')
  @Requires('appointment.create.on_behalf')
  @HttpCode(204)
  @ApiNoContentResponse()
  async change(
    @Current() a: Actor,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: CareChange,
  ) {
    await this.commands.execute(new ChangeItem(a, id, input));
  }
}
