import { acceptOffer, offerOpening } from '../waitlist/store';
import { linkBooking, requestPlan, trackBooking } from '../follow-ups/store';
import { reserve } from './receipts';
import { tag } from '../appointments/conditions';
import { SETTINGS, Settings } from '../settings';
import { ForbiddenException, Injectable, Inject } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { readCatalogue, termsFor } from '../catalogue';
import type { BookingTerms, Fact } from '@careflow/contracts';
import { Actor, apply, canSee, requireComplete, RuleViolation } from '../appointments/domain';
import { Appointments, Change } from '../appointments/port';
import { ChartRow, Member, Slot, Visit } from './schema';
import { traceParent, traced } from '../cloud/telemetry';
import { audit } from './audit';

export async function visit(tx: EntityManager, actor: Actor, id: string, lock = false) {
  const row = await tx.findOne(Visit, {
    where: { clinic: actor.clinic, id },
    lock: lock ? { mode: 'pessimistic_write' } : undefined,
  });
  if (!row || !canSee(actor, row)) throw new RuleViolation('missing');
  return row;
}

@Injectable()
export class SqlAppointments implements Appointments {
  constructor(
    private readonly db: DataSource,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}
  async stream(actor: Actor, id: string) {
    await visit(this.db.manager, actor, id);
    const rows: { payload: Fact }[] = await this.db.query(
      'SELECT payload FROM facts WHERE clinic=$1 AND appointment_id=$2 ORDER BY version',
      [actor.clinic, id],
    );
    return rows.map((row) => row.payload);
  }
  async list(actor: Actor, filter: { status?: string; limit: number; offset: number }) {
    const q = this.db
      .getRepository(Visit)
      .createQueryBuilder('a')
      .where('a.clinic=:clinic', { clinic: actor.clinic });
    if (actor.role === 'patient') q.andWhere('a.patientId=:id', { id: actor.id });
    if (actor.role === 'practitioner') q.andWhere('a.doctorId=:id', { id: actor.id });
    if (filter.status) q.andWhere('a.status=:status', { status: filter.status });
    q.orderBy('a.startsAt', 'ASC')
      .addOrderBy('a.id', 'ASC')
      .limit(filter.limit)
      .offset(filter.offset);
    if (actor.role !== 'patient' || filter.status !== 'scheduled') return q.getMany();
    // One chart per appointment. Never put clinical text in the schedule.
    const { entities, raw } = await q
      .leftJoin('charts', 'c', 'c.clinic=a.clinic AND c."appointmentId"=a.id')
      .addSelect(
        `CASE WHEN c.intake ? 'draft' THEN 'draft' WHEN c.intake ? 'submitted' THEN 'submitted' END`,
        'intake_status',
      )
      .getRawAndEntities();
    return entities.map((row, i) => ({
      ...row,
      intakeStatus: raw[i].intake_status ?? undefined,
    }));
  }
  commit(actor: Actor, change: Change) {
    return traced('appointment.commit', () =>
      this.db.transaction(async (tx) => {
        const receipt = await reserve(tx, actor, change);
        if (receipt?.reply) return receipt.reply;
        const { clinic } = actor;
        const previous =
          change.kind === 'booked' ? undefined : await visit(tx, actor, change.id, true);
        const patientId = change.kind === 'booked' ? change.patientId : previous!.patientId;
        if (change.kind === 'started') {
          const [called] = await tx.query(
            'SELECT 1 FROM appointments WHERE clinic=$1 AND id=$2 AND called_at IS NOT NULL AND ($3::uuid IS NULL OR arrival_id=$3)',
            [clinic, change.id, change.arrivalId ?? null],
          );
          if (!called) throw new RuleViolation('transition');
        }
        if (actor.role === 'patient' && actor.id !== patientId) throw new ForbiddenException();
        if (change.match && previous && tag(previous) !== change.match)
          throw new RuleViolation('precondition');
        // Compare under the visit lock, after checking access and before reading the new slot.
        if (
          (change.kind === 'rescheduled' || change.kind === 'cancelled') &&
          change.expectedVersion !== undefined
        ) {
          if (previous!.version !== change.expectedVersion) throw new RuleViolation('stale');
          // Arrivals share this lock but do not increment the appointment version.
          if (actor.role === 'receptionist' || actor.role === 'admin') {
            const [arrived] = await tx.query(
              'SELECT 1 FROM appointments WHERE clinic=$1 AND id=$2 AND arrival_id IS NOT NULL',
              [clinic, change.id],
            );
            if (arrived) throw new RuleViolation('transition');
          }
        }
        if (
          change.kind === 'booked' &&
          !(await tx.existsBy(Member, { clinic, id: patientId, role: 'patient' }))
        )
          throw new RuleViolation('missing');

        const slotId = 'slotId' in change ? change.slotId : previous!.slotId;
        // Lock both ends in a stable order before releasing capacity to a new patient.
        if (previous && (change.kind === 'cancelled' || change.kind === 'rescheduled'))
          await tx.query(
            'SELECT id FROM slots WHERE clinic=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',
            [clinic, [previous.slotId, slotId]],
          );
        const slot = await tx.findOne(Slot, {
          where: { clinic, id: slotId },
          select: { id: true, startsAt: true, doctorId: true, optionIds: true },
          ...('slotId' in change ? { lock: { mode: 'pessimistic_read' as const } } : {}),
        });
        if (!slot || (actor.role === 'practitioner' && slot.doctorId !== actor.id))
          throw new RuleViolation('missing');
        if ('slotId' in change) {
          const [eligible] = await tx.query(
            "SELECT 1 FROM members WHERE clinic=$1 AND id=$2 AND role='practitioner' AND access_state='active' FOR SHARE",
            [clinic, slot.doctorId],
          );
          if (!eligible) throw new RuleViolation('missing');
        }
        if ('slotId' in change && +slot.startsAt <= Date.now()) throw new RuleViolation('past');
        if (
          change.kind === 'rescheduled' &&
          (slot.id === previous!.slotId || slot.doctorId !== previous!.doctorId)
        )
          throw new RuleViolation('transition');

        let terms: BookingTerms | undefined;
        if (change.kind === 'booked' || change.kind === 'rescheduled') {
          const optionId =
            change.kind === 'booked' ? change.optionId : previous?.terms?.optionId;
          if (optionId) {
            if (!slot.optionIds.includes(optionId)) throw new RuleViolation('transition');
            // Keep a concurrent manager edit on one side of quote validation and commit.
            await tx.query(
              'SELECT id FROM healthcare_services WHERE clinic=$1 ORDER BY id FOR SHARE',
              [clinic],
            );
            const { services } = await readCatalogue(tx, clinic);
            const service = services.find((s) => s.options.some((o) => o.id === optionId));
            const option = service?.options.find((o) => o.id === optionId);
            if (!service || !option) throw new RuleViolation('transition');
            if (change.kind === 'booked') {
              if (option.quote !== change.quote) throw new RuleViolation('quote');
              terms = termsFor(service, option);
            } else {
              const agreed = previous!.terms!;
              if (
                agreed.serviceId !== service.id ||
                agreed.mode !== option.mode ||
                (option.mode === 'in_person' &&
                  (agreed.location?.id !== option.location.id ||
                    agreed.location.address !== option.location.address))
              )
                throw new RuleViolation('transition');
            }
          } else if (slot.optionIds.length) throw new RuleViolation('transition');
        }
        // Only a server-side ticket can supply an appointment UUID.
        const id = change.kind === 'booked' ? (change.ticketId ?? randomUUID()) : change.id;
        if (change.kind === 'booked' && change.ticketId) {
          const [, count] = await tx.query(
            'DELETE FROM waiting_tickets WHERE clinic=$1 AND patient_id=$2 AND id=$3',
            [clinic, patientId, id],
          );
          if (count !== 1) throw new RuleViolation('occupied');
        }
        const event: Fact = {
          ...(terms ? { schemaVersion: 2 as const, terms } : {}),
          eventId: randomUUID(),
          appointmentId: id,
          clinic,
          patientId,
          slotId,
          doctorId: slot.doctorId,
          startsAt: slot.startsAt.toISOString(),
          at: new Date().toISOString(),
          version: (previous?.version ?? 0) + 1,
          kind: change.kind,
        };
        const next = apply(previous, event);
        if (change.kind === 'booked' && change.offerId)
          await acceptOffer(tx, actor, change.offerId, slot.id, change.optionId);
        // Unique indexes arbitrate concurrent writers. A prior availability query is only a hint.
        if (!previous) {
          await tx.insert(Visit, next);
          await tx.insert(ChartRow, {
            clinic,
            appointmentId: id,
            chart: { notes: '', documents: [], prescription: 'none' },
          });
        } else {
          await tx.update(Visit, { clinic, id }, next);
          if (previous?.terms && (change.kind === 'cancelled' || change.kind === 'rescheduled'))
            await offerOpening(tx, clinic, previous.slotId, patientId);
        }
        if (change.kind === 'started' || change.kind === 'cancelled') {
          // A private draft is no longer editable or useful. Never promote it on start.
          await tx.query(
            `UPDATE charts SET intake=intake-'draft'
            WHERE clinic=$1 AND "appointmentId"=$2 AND intake ? 'draft'`,
            [clinic, id],
          );
        }
        if (change.kind === 'booked' && change.followUp)
          await linkBooking(tx, actor, next, change.followUp);
        if (
          change.kind === 'cancelled' ||
          change.kind === 'rescheduled' ||
          change.kind === 'completed'
        )
          await trackBooking(tx, actor, next, change.kind);
        if (change.kind === 'completed') {
          const { chart } = await tx.findOneByOrFail(ChartRow, { clinic, appointmentId: id });
          requireComplete(chart, change.expectedRevision);
          if (change.plan) await requestPlan(tx, actor, next, change.plan);
          await tx.query(
            'INSERT INTO invoices(appointment_id,clinic,cents) VALUES ($1,$2,$3)',
            [id, clinic, previous!.terms?.cents ?? change.cents],
          );
        }
        await tx.query(
          'INSERT INTO facts(id,clinic,appointment_id,version,payload) VALUES ($1,$2,$3,$4,$5)',
          [event.eventId, clinic, id, event.version, event],
        );
        await tx.query('INSERT INTO outbox(event_id,traceparent) VALUES ($1,$2)', [
          event.eventId,
          traceParent(),
        ]);
        if (this.settings.notifications)
          await tx.query('INSERT INTO notification_outbox(event_id) VALUES ($1)', [
            event.eventId,
          ]);
        await audit(tx, actor, event.kind, id, 'reason' in change ? change.reason : undefined);
        await receipt?.save?.(next);
        return next;
      }),
    );
  }
}
