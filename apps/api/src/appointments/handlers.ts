import {
  Command,
  CommandHandler,
  ICommandHandler,
  IQueryHandler,
  Query,
  QueryHandler,
} from '@nestjs/cqrs';
import { Actor, Appointment, replay } from './domain';
import { Appointments, Change } from './port';

type Input<K extends Change['kind']> = Omit<Extract<Change, { kind: K }>, 'kind'>;

export class BookAppointment extends Command<Appointment> {
  constructor(
    readonly actor: Actor,
    readonly input: Input<'booked'>,
  ) {
    super();
  }
}

@CommandHandler(BookAppointment)
export class BookAppointmentHandler implements ICommandHandler<BookAppointment> {
  constructor(private readonly appointments: Appointments) {}
  execute({ actor, input }: BookAppointment) {
    return this.appointments.commit(actor, { ...input, kind: 'booked' });
  }
}

export class RescheduleAppointment extends Command<Appointment> {
  constructor(
    readonly actor: Actor,
    readonly input: Input<'rescheduled'>,
  ) {
    super();
  }
}

@CommandHandler(RescheduleAppointment)
export class RescheduleAppointmentHandler implements ICommandHandler<RescheduleAppointment> {
  constructor(private readonly appointments: Appointments) {}
  execute({ actor, input }: RescheduleAppointment) {
    return this.appointments.commit(actor, { ...input, kind: 'rescheduled' });
  }
}

export class CancelAppointment extends Command<Appointment> {
  constructor(
    readonly actor: Actor,
    readonly input: Input<'cancelled'>,
  ) {
    super();
  }
}

@CommandHandler(CancelAppointment)
export class CancelAppointmentHandler implements ICommandHandler<CancelAppointment> {
  constructor(private readonly appointments: Appointments) {}
  execute({ actor, input }: CancelAppointment) {
    return this.appointments.commit(actor, { ...input, kind: 'cancelled' });
  }
}

export class StartConsultation extends Command<Appointment> {
  constructor(
    readonly actor: Actor,
    readonly input: Input<'started'>,
  ) {
    super();
  }
}

@CommandHandler(StartConsultation)
export class StartConsultationHandler implements ICommandHandler<StartConsultation> {
  constructor(private readonly appointments: Appointments) {}
  execute({ actor, input }: StartConsultation) {
    return this.appointments.commit(actor, { ...input, kind: 'started' });
  }
}

export class CompleteConsultation extends Command<Appointment> {
  constructor(
    readonly actor: Actor,
    readonly input: Input<'completed'>,
  ) {
    super();
  }
}

@CommandHandler(CompleteConsultation)
export class CompleteConsultationHandler implements ICommandHandler<CompleteConsultation> {
  constructor(private readonly appointments: Appointments) {}
  execute({ actor, input }: CompleteConsultation) {
    return this.appointments.commit(actor, { ...input, kind: 'completed' });
  }
}

export class ListAppointments extends Query<Appointment[]> {
  constructor(
    readonly actor: Actor,
    readonly filter: Parameters<Appointments['list']>[1],
  ) {
    super();
  }
}
@QueryHandler(ListAppointments)
class ListAppointmentsHandler implements IQueryHandler<ListAppointments> {
  constructor(private readonly appointments: Appointments) {}
  execute({ actor, filter }: ListAppointments) {
    return this.appointments.list(actor, filter);
  }
}

export class AppointmentHistory extends Query<{
  state: Appointment;
  events: Awaited<ReturnType<Appointments['stream']>>;
}> {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {
    super();
  }
}
@QueryHandler(AppointmentHistory)
export class HistoryHandler implements IQueryHandler<AppointmentHistory> {
  constructor(private readonly appointments: Appointments) {}
  async execute({ actor, id }: AppointmentHistory) {
    const events = await this.appointments.stream(actor, id);
    return { state: replay(events), events };
  }
}

export const schedulingHandlers = [
  BookAppointmentHandler,
  RescheduleAppointmentHandler,
  CancelAppointmentHandler,
  StartConsultationHandler,
  CompleteConsultationHandler,
  ListAppointmentsHandler,
  HistoryHandler,
];
