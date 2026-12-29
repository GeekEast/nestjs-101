import type { BookingTerms, Clinic, Fact, Kind } from '@careflow/contracts';

export type Role = 'patient' | 'practitioner' | 'receptionist' | 'admin';
export type Claim = 'schedule' | 'consult' | 'finance' | 'audit';
export interface Actor {
  id: string;
  clinic: Clinic;
  role: Role;
  claims: Claim[];
}
export type Problem =
  | 'key_reused'
  | 'precondition'
  | 'missing'
  | 'occupied'
  | 'transition'
  | 'incomplete'
  | 'past'
  | 'stale'
  | 'quote';
export class RuleViolation extends Error {
  constructor(readonly code: Problem) {
    super(code);
  }
}

export type Status = 'scheduled' | 'cancelled' | 'in_progress' | 'completed';
export interface Appointment {
  terms?: BookingTerms;
  clinic: Clinic;
  id: string;
  patientId: string;
  doctorId: string;
  slotId: string;
  startsAt: Date;
  version: number;
  status: Status;
}

export const prescriptionStates = ['none', 'pending', 'approved', 'declined'] as const;

export interface Chart {
  notes: string;
  summary?: string;
  followUp?: string;
  revision?: number;
  prescription: (typeof prescriptionStates)[number];
  documents: ('certificate' | 'referral' | 'pathology')[];
}

// Each fact has one legal predecessor. The catalogue reads this same table.
const lifecycle: Record<Kind, [Status | undefined, Status]> = {
  booked: [undefined, 'scheduled'],
  rescheduled: ['scheduled', 'scheduled'],
  cancelled: ['scheduled', 'cancelled'],
  started: ['scheduled', 'in_progress'],
  completed: ['in_progress', 'completed'],
};

export function transition(status: Status | undefined, kind: Kind): Status {
  if (!Object.hasOwn(lifecycle, kind) || lifecycle[kind][0] !== status)
    throw new RuleViolation('transition');
  return lifecycle[kind][1];
}

export function apply(previous: Appointment | undefined, event: Fact): Appointment {
  if (
    (event.schemaVersion !== undefined &&
      (event.schemaVersion !== 2 || event.kind !== 'booked' || !event.terms)) ||
    (!!event.terms &&
      (event.schemaVersion !== 2 ||
        !event.terms.optionId ||
        !event.terms.serviceId ||
        !event.terms.serviceName ||
        event.terms.durationMinutes !== 30 ||
        (event.terms.location !== undefined &&
          (!event.terms.location?.id ||
            !event.terms.location.name ||
            !event.terms.location.address ||
            !event.terms.location.timeZone)) ||
        !Number.isSafeInteger(event.terms.cents) ||
        event.terms.cents <= 0 ||
        event.terms.currency !== 'AUD' ||
        !['video', 'phone', 'in_person'].includes(event.terms.mode) ||
        (event.terms.mode === 'in_person') !== !!event.terms.location)) ||
    event.version !== (previous?.version ?? 0) + 1 ||
    (previous &&
      (event.clinic !== previous.clinic ||
        event.appointmentId !== previous.id ||
        event.patientId !== previous.patientId ||
        event.doctorId !== previous.doctorId ||
        (event.kind !== 'rescheduled' && event.slotId !== previous.slotId)))
  )
    throw new RuleViolation('stale');
  return {
    ...((previous?.terms ?? event.terms) && { terms: previous?.terms ?? event.terms }),
    clinic: event.clinic,
    id: event.appointmentId,
    patientId: event.patientId,
    doctorId: event.doctorId,
    slotId: event.slotId,
    startsAt: new Date(event.startsAt),
    version: event.version,
    status: transition(previous?.status, event.kind),
  };
}

export function replay(history: Fact[]) {
  let state: Appointment | undefined;
  for (const event of history) state = apply(state, event);
  if (!state) throw new RuleViolation('missing');
  return state;
}

export function checkRevision(chart: Chart, expected?: number) {
  if ((chart.revision ?? 0) !== (expected ?? 0)) throw new RuleViolation('stale');
}

export function requireComplete(chart: Chart, expected?: number) {
  checkRevision(chart, expected);
  if (chart.revision && !chart.summary?.trim()) throw new RuleViolation('incomplete');
  if (!chart.notes.trim() || chart.prescription === 'pending')
    throw new RuleViolation('incomplete');
}

export function canSee(actor: Actor, appt: Appointment) {
  return (
    actor.clinic === appt.clinic &&
    (actor.role === 'patient'
      ? actor.id === appt.patientId
      : actor.role === 'practitioner'
        ? actor.id === appt.doctorId
        : actor.role === 'receptionist' || actor.role === 'admin')
  );
}

export function canReadChart(actor: Actor, appt: Appointment) {
  return canSee(actor, appt) && (actor.role === 'patient' || actor.role === 'practitioner');
}

// Use the same allowlist for reads and command replies. Preserve the legacy
// string field without disclosing any internal text to a patient.
export function chartFor(actor: Actor, appt: Appointment, chart: Chart): Chart {
  if (!canReadChart(actor, appt)) throw new RuleViolation('missing');
  const clinician = actor.role === 'practitioner';
  return {
    notes: clinician ? chart.notes : '',
    documents: chart.documents,
    prescription: chart.prescription,
    ...(clinician ? { revision: chart.revision ?? 0 } : {}),
    ...(clinician || appt.status === 'completed'
      ? { summary: chart.summary, followUp: chart.followUp }
      : {}),
  };
}
