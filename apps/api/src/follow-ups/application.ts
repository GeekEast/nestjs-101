import { ForbiddenException } from '@nestjs/common';
import { CommandHandler, QueryHandler, ICommandHandler, IQueryHandler } from '@nestjs/cqrs';
import { DataSource } from 'typeorm';
import { type Actor, RuleViolation } from '../appointments/domain';
import { sampleClinicians } from '../db/sample-schedule';
import { readCatalogue } from '../catalogue';
import { changePlan, findPlan, planFields, planSource } from './store';
import type { Decision, Plan } from './domain';
import type { FollowUpView, FollowUpOpening } from './views';

export class UpdateFollowUp {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly change: Decision,
  ) {}
}
@CommandHandler(UpdateFollowUp)
class UpdateFollowUpHandler implements ICommandHandler<UpdateFollowUp> {
  constructor(private readonly db: DataSource) {}
  async execute({ actor, id, change }: UpdateFollowUp) {
    const allowed =
      actor.role === 'practitioner'
        ? ['edit', 'withdraw', 'reopen']
        : actor.role === 'patient'
          ? ['help', 'decline']
          : ['callback', 'unreachable', 'review', 'decline'];
    if (!allowed.includes(change.action)) throw new ForbiddenException();
    await this.db.transaction((tx) => changePlan(tx, actor, id, change));
  }
}
const doctorName = (handle: string, name: string) => sampleClinicians.get(handle)?.name ?? name;
type Joined = Plan & {
  patient: string;
  doctor: string;
  handle: string;
  service: string;
  instructions?: string;
  startsAt?: Date;
  bookedWith?: string;
  bookedHandle: string;
  events: FollowUpView['events'];
};
export class ListFollowUps {
  constructor(readonly actor: Actor) {}
}
@QueryHandler(ListFollowUps)
class ListFollowUpsHandler implements IQueryHandler<ListFollowUps> {
  constructor(private readonly db: DataSource) {}
  async execute({ actor }: ListFollowUps): Promise<FollowUpView[]> {
    const patient = actor.role === 'patient',
      staff = !patient && actor.role !== 'practitioner';
    // Reception has a separate projection. Never join a chart for the recall queue.
    const rows = await this.db.query<Joined[]>(
      `SELECT ${planFields},p.name AS patient,d.name AS doctor,d.handle,s.name AS service,
 b."startsAt",m.name AS "bookedWith",m.handle AS "bookedHandle",
 ${patient ? "c.chart->>'followUp' AS instructions," : ''}
 ${
   patient
     ? "'[]'::jsonb"
     : `(SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
 'action',e.action,'at',e.happened_at,'outside',e.outside_window,'reason',e.reason,
 'callback',e.callback,'byReception',e.actor NOT IN(a."patientId",a."doctorId"))) ORDER BY e.revision DESC)
 FROM follow_up_events e WHERE e.source=f.source)`
 } AS events
 FROM ${planSource}
 JOIN members p ON p.clinic=f.clinic AND p.id=a."patientId"
 JOIN members d ON d.clinic=f.clinic AND d.id=a."doctorId"
 JOIN healthcare_services s ON s.clinic=f.clinic AND s.id=f.service_id
 LEFT JOIN appointments b ON b.clinic=f.clinic AND b.id=f.booking
 LEFT JOIN members m ON m.clinic=f.clinic AND m.id=b."doctorId"
 ${patient ? 'JOIN charts c ON c.clinic=f.clinic AND c."appointmentId"=f.source' : ''}
 WHERE f.clinic=$1 AND ${staff ? `f.state='open' AND (f.help OR f.callback IS NOT NULL OR f.last_day<(now() AT TIME ZONE 'Australia/Sydney')::date OR f.review)` : patient ? "a.\"patientId\"=$2 AND f.state IN ('open','booked')" : 'a."doctorId"=$2'}
 ORDER BY f.review DESC,f.help DESC,f.state='open' DESC,f.last_day,f.source`,
      staff ? [actor.clinic] : [actor.clinic, actor.id],
    );
    return rows.map((r) => ({
      source: r.source,
      revision: r.revision,
      service: r.service,
      from: r.from,
      to: r.to,
      anyDoctor: r.anyDoctor,
      modes: r.modes,
      patient: r.patient,
      patientId: r.patientId,
      doctorId: r.doctorId,
      doctor: doctorName(r.handle, r.doctor),
      state: r.state,
      help: r.help,
      review: r.review,
      ...(r.booking
        ? {
            booking: r.booking,
            startsAt: r.startsAt,
            bookedWith: doctorName(r.bookedHandle, r.bookedWith!),
          }
        : {}),
      ...(r.callback ? { callback: r.callback } : {}),
      ...(r.instructions ? { instructions: r.instructions } : {}),
      events: r.events,
    }));
  }
}

export class FollowUpTimes {
  constructor(
    readonly actor: Actor,
    readonly id: string,
    readonly from: string,
  ) {}
}
@QueryHandler(FollowUpTimes)
class FollowUpTimesHandler implements IQueryHandler<FollowUpTimes> {
  constructor(private readonly db: DataSource) {}
  async execute({ actor, id, from }: FollowUpTimes): Promise<FollowUpOpening[]> {
    const p = await findPlan(this.db.manager, actor, id);
    if (p.state !== 'open') throw new RuleViolation('transition');
    const service = (await readCatalogue(this.db.manager, actor.clinic)).services.find(
      (s) => s.id === p.serviceId,
    );
    if (!service) return [];
    const rows = await this.db.query<
      {
        slotId: string;
        doctorId: string;
        name: string;
        handle: string;
        startsAt: Date;
        ids: string[];
      }[]
    >(
      `SELECT s.id AS "slotId",s."doctorId",s."startsAt",s.option_ids AS ids,m.name,m.handle
 FROM slots s JOIN members m ON m.clinic=s.clinic AND m.id=s."doctorId" AND m.access_state='active' AND m.role='practitioner'
 WHERE s.clinic=$1 AND s.published AND s."startsAt">now() AND ($3::boolean OR s."doctorId"=$4)
 AND NOT cancellation_hold(s.id)
 AND s."startsAt">=($2::date::timestamp AT TIME ZONE 'Australia/Sydney')
 AND s."startsAt"<(($2::date+7)::timestamp AT TIME ZONE 'Australia/Sydney')
 AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.clinic=s.clinic AND a.status<>'cancelled'
 AND (a."slotId"=s.id OR (a."patientId"=$5 AND a."startsAt"=s."startsAt")))
 ORDER BY s."startsAt",s.id`,
      [actor.clinic, from, p.anyDoctor, p.doctorId, p.patientId],
    );
    return rows.flatMap((s) =>
      service.options.flatMap((o): FollowUpOpening[] =>
        o.mode === 'phone' || !p.modes.includes(o.mode) || !s.ids.includes(o.id)
          ? []
          : [
              {
                slotId: s.slotId,
                doctorId: s.doctorId,
                doctor: doctorName(s.handle, s.name),
                startsAt: s.startsAt,
                mode: o.mode,
                optionId: o.id,
                quote: o.quote,
                cents: service.feeCents,
                ...(o.mode === 'in_person'
                  ? { location: o.location.name, address: o.location.address }
                  : {}),
              },
            ],
      ),
    );
  }
}
export const followUpHandlers = [
  UpdateFollowUpHandler,
  ListFollowUpsHandler,
  FollowUpTimesHandler,
];
