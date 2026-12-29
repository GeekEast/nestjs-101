import { CommandHandler, QueryHandler, ICommandHandler, IQueryHandler } from '@nestjs/cqrs';
import { Actor } from '../appointments/domain';
import { SupportDesk } from './desk';

export class RequestInvoiceReview {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly reason: string,
  ) {}
}
@CommandHandler(RequestInvoiceReview)
export class RequestInvoiceReviewHandler implements ICommandHandler<RequestInvoiceReview> {
  constructor(private readonly desk: SupportDesk) {}
  execute({ actor, id, reason }: RequestInvoiceReview) {
    return this.desk.review(actor, id, reason);
  }
}

export class ResolveInvoiceReview {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {}
}
@CommandHandler(ResolveInvoiceReview)
export class ResolveInvoiceReviewHandler implements ICommandHandler<ResolveInvoiceReview> {
  constructor(private readonly desk: SupportDesk) {}
  execute({ actor, id }: ResolveInvoiceReview) {
    return this.desk.review(actor, id);
  }
}

export class RetryNotification {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {}
}
@CommandHandler(RetryNotification)
export class RetryNotificationHandler implements ICommandHandler<RetryNotification> {
  constructor(private readonly desk: SupportDesk) {}
  execute({ actor, id }: RetryNotification) {
    return this.desk.retry(actor, id);
  }
}

export class GetDeskSchedule {
  constructor(
    readonly actor: Actor,
    readonly date: string,
  ) {}
}
@QueryHandler(GetDeskSchedule)
export class GetDeskScheduleHandler implements IQueryHandler<GetDeskSchedule> {
  constructor(private readonly desk: SupportDesk) {}
  execute({ actor, date }: GetDeskSchedule) {
    return this.desk.day(actor, date);
  }
}

export class GetDeskPatient {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {}
}
@QueryHandler(GetDeskPatient)
export class GetDeskPatientHandler implements IQueryHandler<GetDeskPatient> {
  constructor(private readonly desk: SupportDesk) {}
  execute({ actor, id }: GetDeskPatient) {
    return this.desk.patient(actor, id);
  }
}

export class GetDeskInvoices {
  constructor(readonly actor: Actor) {}
}
@QueryHandler(GetDeskInvoices)
export class GetDeskInvoicesHandler implements IQueryHandler<GetDeskInvoices> {
  constructor(private readonly desk: SupportDesk) {}
  execute({ actor }: GetDeskInvoices) {
    return this.desk.billing(actor);
  }
}

export class GetDeskActivity {
  constructor(readonly actor: Actor) {}
}
@QueryHandler(GetDeskActivity)
export class GetDeskActivityHandler implements IQueryHandler<GetDeskActivity> {
  constructor(private readonly desk: SupportDesk) {}
  execute({ actor }: GetDeskActivity) {
    return this.desk.activity(actor);
  }
}

export class SearchDeskPatients {
  constructor(
    readonly actor: Actor,
    readonly text: string,
  ) {}
}
@QueryHandler(SearchDeskPatients)
export class SearchDeskPatientsHandler implements IQueryHandler<SearchDeskPatients> {
  constructor(private readonly desk: SupportDesk) {}
  execute({ actor, text }: SearchDeskPatients) {
    return this.desk.search(actor, text);
  }
}
export const supportHandlers = [
  RequestInvoiceReviewHandler,
  ResolveInvoiceReviewHandler,
  RetryNotificationHandler,
  GetDeskScheduleHandler,
  GetDeskPatientHandler,
  GetDeskInvoicesHandler,
  GetDeskActivityHandler,
  SearchDeskPatientsHandler,
];
