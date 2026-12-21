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
