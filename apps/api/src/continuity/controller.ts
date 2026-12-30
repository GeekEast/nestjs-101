import { Body, Controller, Get, Post, Param, ParseUUIDPipe, HttpCode } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiTags, ApiOkResponse, ApiNoContentResponse, ApiCookieAuth } from '@nestjs/swagger';
import { Current, Roles, SupportOnly } from '../access/access';
import { Requires } from '../access/authorization';
import type { Actor } from '../appointments/domain';
import { ReadCare, ReadEntries, OpenItem, ChangeItem } from './application';
import { CareBoard, CareChange, Entry, NewItem } from './model';

@ApiTags('Continuity')
@Controller('continuity')
export class ContinuityController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get()
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: CareBoard })
  board(@Current() a: Actor) {
    return this.queries.execute(new ReadCare(a));
  }
  @Get(':id')
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: [Entry] })
  entries(@Current() a: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.execute(new ReadEntries(a, id));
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
  @Get()
  @Requires('schedule.read')
  @ApiOkResponse({ type: CareBoard })
  board(@Current() a: Actor) {
    return this.queries.execute(new ReadCare(a));
  }
  @Get(':id')
  @Requires('schedule.read')
  @ApiOkResponse({ type: [Entry] })
  entries(@Current() a: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.queries.execute(new ReadEntries(a, id));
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
