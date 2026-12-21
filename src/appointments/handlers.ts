import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { Actor, replay } from './domain';
import { Appointments, Change } from './port';

export class ChangeAppointment {
  constructor(
    readonly actor: Actor,
    readonly change: Change,
  ) {}
}
export class AppointmentHistory {
  constructor(
    readonly actor: Actor,
    readonly id: string,
  ) {}
}

@CommandHandler(ChangeAppointment)
export class ChangeHandler implements ICommandHandler<ChangeAppointment> {
  constructor(private readonly appointments: Appointments) {}
  execute({ actor, change }: ChangeAppointment) {
    return this.appointments.commit(actor, change);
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
