import { Module, Controller, Get, Post, Body, Query } from '@nestjs/common';
import { ApiTags, ApiOkResponse } from '@nestjs/swagger';
import { Current, Roles } from '../access/access';
import type { Actor } from '../appointments/domain';
import {
  RecordScope,
  TimelineQuery,
  OtherClinic,
  Sharing,
  RecordOverview,
  TimelinePage,
} from './models';
import { MedicalRecords } from './records';

@ApiTags('Medical records')
@Controller('medical-record')
class RecordController {
  constructor(private readonly records: MedicalRecords) {}
  @Get()
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: RecordOverview })
  overview(@Current() actor: Actor, @Query() q: RecordScope) {
    return this.records.overview(actor, q);
  }
  @Get('timeline')
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: TimelinePage })
  timeline(@Current() actor: Actor, @Query() q: TimelineQuery) {
    return this.records.timeline(actor, q);
  }
  @Post('join')
  @Roles('patient')
  join(@Current() actor: Actor, @Body() input: OtherClinic) {
    return this.records.join(actor, input.clinic);
  }
  @Post('sharing')
  @Roles('patient')
  share(@Current() actor: Actor, @Body() input: Sharing) {
    return this.records.share(actor, input);
  }
}
@Module({ controllers: [RecordController], providers: [MedicalRecords] })
export class MedicalRecordsModule {}
