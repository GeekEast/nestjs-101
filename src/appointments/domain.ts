export type Clinic = 'sandbox' | 'north' | 'south';
export type Role = 'patient' | 'practitioner' | 'receptionist' | 'admin';
export type Claim = 'schedule' | 'consult' | 'finance' | 'audit';
export interface Actor {
  id: string;
  clinic: Clinic;
  role: Role;
  claims: Claim[];
}
export type Problem = 'missing' | 'occupied' | 'transition' | 'incomplete' | 'past' | 'stale';
export class RuleViolation extends Error {
  constructor(readonly code: Problem) {
    super(code);
  }
}

export type Status = 'scheduled' | 'cancelled' | 'in_progress' | 'completed';
export const kinds = ['booked', 'rescheduled', 'cancelled', 'started', 'completed'] as const;
export type Kind = (typeof kinds)[number];
export interface Appointment {
  clinic: Clinic;
  id: string;
  patientId: string;
  doctorId: string;
  slotId: string;
  startsAt: Date;
  version: number;
  status: Status;
}

// The integration contract deliberately omits chart text and login identifiers.
export interface Fact {
  eventId: string;
  appointmentId: string;
  clinic: Clinic;
  patientId: string;
  doctorId: string;
  slotId: string;
  startsAt: string;
  version: number;
  kind: Kind;
  at: string;
}
export interface Chart {
  notes: string;
  prescription: 'none' | 'pending' | 'approved' | 'declined';
  documents: ('certificate' | 'referral' | 'pathology')[];
}

export function transition(status: Status | undefined, kind: Kind): Status {
  if (!status && kind === 'booked') return 'scheduled';
  if (status === 'scheduled') {
    if (kind === 'rescheduled') return 'scheduled';
    if (kind === 'cancelled') return 'cancelled';
    if (kind === 'started') return 'in_progress';
  }
  if (status === 'in_progress' && kind === 'completed') return 'completed';
  throw new RuleViolation('transition');
}

export function apply(previous: Appointment | undefined, event: Fact): Appointment {
  if (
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

export function requireComplete(chart: Chart) {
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
        : true)
  );
}

export function canReadChart(actor: Actor, appt: Appointment) {
  return canSee(actor, appt) && (actor.role === 'patient' || actor.role === 'practitioner');
}
