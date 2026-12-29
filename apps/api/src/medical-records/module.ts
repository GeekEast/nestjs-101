import { AuthorizationModule } from '../access/authorization';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  JoinClinic,
  ChangeRecordSharing,
  EditRecordEntry,
  ReviewAllergies,
  GetRecordOverview,
  GetRecordTimeline,
  recordHandlers,
} from './application';
import { Module, Controller, Get, Post, Body, Query } from '@nestjs/common';
import { ApiTags, ApiOkResponse } from '@nestjs/swagger';
import { Current, Roles } from '../access/access';
import type { Actor } from '../appointments/domain';
import {
  RecordScope,
  TimelineQuery,
  OtherClinic,
  Sharing,
  AllergyReview,
  EditRecord,
  RecordOverview,
  TimelinePage,
} from './models';
import { MedicalRecords } from './records';

@ApiTags('Medical records')
@Controller('medical-record')
class RecordController {
  constructor(
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
  ) {}
  @Get()
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: RecordOverview })
  overview(@Current() actor: Actor, @Query() q: RecordScope) {
    return this.queries.execute(new GetRecordOverview(actor, q));
  }
  @Get('timeline')
  @Roles('patient', 'practitioner')
  @ApiOkResponse({ type: TimelinePage })
  timeline(@Current() actor: Actor, @Query() q: TimelineQuery) {
    return this.queries.execute(new GetRecordTimeline(actor, q));
  }
  @Post('entries')
  @Roles('practitioner')
  edit(@Current() actor: Actor, @Body() input: EditRecord) {
    return this.commands.execute(new EditRecordEntry(actor, input));
  }
  @Post('allergy-review')
  @Roles('practitioner')
  review(@Current() actor: Actor, @Body() input: AllergyReview) {
    return this.commands.execute(new ReviewAllergies(actor, input));
  }
  @Post('join')
  @Roles('patient')
  join(@Current() actor: Actor, @Body() input: OtherClinic) {
    return this.commands.execute(new JoinClinic(actor, input.clinic));
  }
  @Post('sharing')
  @Roles('patient')
  share(@Current() actor: Actor, @Body() input: Sharing) {
    return this.commands.execute(new ChangeRecordSharing(actor, input));
  }
}

@Module({
  imports: [AuthorizationModule],
  controllers: [RecordController],
  providers: [MedicalRecords, ...recordHandlers],
})
export class MedicalRecordsModule {}
