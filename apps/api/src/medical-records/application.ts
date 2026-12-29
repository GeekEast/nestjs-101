import { CommandHandler, QueryHandler, ICommandHandler, IQueryHandler } from '@nestjs/cqrs';
import type { Actor } from '../appointments/domain';
import type {
  RecordScope,
  TimelineQuery,
  OtherClinic,
  Sharing,
  AllergyReview,
  EditRecord,
} from './models';
import { MedicalRecords } from './records';
export class JoinClinic {
  constructor(
    readonly actor: Actor,
    readonly destination: OtherClinic['clinic'],
  ) {}
}
@CommandHandler(JoinClinic)
export class JoinClinicHandler implements ICommandHandler<JoinClinic> {
  constructor(private readonly records: MedicalRecords) {}
  execute({ actor, destination }: JoinClinic) {
    return this.records.join(actor, destination);
  }
}

export class ChangeRecordSharing {
  constructor(
    readonly actor: Actor,
    readonly input: Sharing,
  ) {}
}
@CommandHandler(ChangeRecordSharing)
export class ChangeRecordSharingHandler implements ICommandHandler<ChangeRecordSharing> {
  constructor(private readonly records: MedicalRecords) {}
  execute({ actor, input }: ChangeRecordSharing) {
    return this.records.share(actor, input);
  }
}

export class EditRecordEntry {
  constructor(
    readonly actor: Actor,
    readonly input: EditRecord,
  ) {}
}
@CommandHandler(EditRecordEntry)
export class EditRecordEntryHandler implements ICommandHandler<EditRecordEntry> {
  constructor(private readonly records: MedicalRecords) {}
  execute({ actor, input }: EditRecordEntry) {
    return this.records.edit(actor, input);
  }
}

export class ReviewAllergies {
  constructor(
    readonly actor: Actor,
    readonly input: AllergyReview,
  ) {}
}
@CommandHandler(ReviewAllergies)
export class ReviewAllergiesHandler implements ICommandHandler<ReviewAllergies> {
  constructor(private readonly records: MedicalRecords) {}
  execute({ actor, input }: ReviewAllergies) {
    return this.records.review(actor, input);
  }
}

export class GetRecordOverview {
  constructor(
    readonly actor: Actor,
    readonly scope: RecordScope,
  ) {}
}
@QueryHandler(GetRecordOverview)
export class GetRecordOverviewHandler implements IQueryHandler<GetRecordOverview> {
  constructor(private readonly records: MedicalRecords) {}
  execute({ actor, scope }: GetRecordOverview) {
    return this.records.overview(actor, scope);
  }
}

export class GetRecordTimeline {
  constructor(
    readonly actor: Actor,
    readonly scope: TimelineQuery,
  ) {}
}
@QueryHandler(GetRecordTimeline)
export class GetRecordTimelineHandler implements IQueryHandler<GetRecordTimeline> {
  constructor(private readonly records: MedicalRecords) {}
  execute({ actor, scope }: GetRecordTimeline) {
    return this.records.timeline(actor, scope);
  }
}
export const recordHandlers = [
  JoinClinicHandler,
  ChangeRecordSharingHandler,
  EditRecordEntryHandler,
  ReviewAllergiesHandler,
  GetRecordOverviewHandler,
  GetRecordTimelineHandler,
];
