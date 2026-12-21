export type Clinic = 'sandbox' | 'north' | 'south';
export const kinds = ['booked', 'rescheduled', 'cancelled', 'started', 'completed'] as const;
export type Kind = (typeof kinds)[number];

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

export interface Channels {
  namespace: string;
  rabbit: string;
  nats: string;
}
export const queue = (c: Channels) => c.namespace + '.activity.v1';
export const subject = (c: Channels) => c.namespace + '.patient-services.v1';
export type RequestMessage = { clinic: Clinic } & (
  | { op: 'timeline' | 'join'; patientId: string }
  | { op: 'front' }
  | { op: 'ack'; ticketId: string }
);
export interface Ticket {
  ticketId: string;
  patientId: string;
}
