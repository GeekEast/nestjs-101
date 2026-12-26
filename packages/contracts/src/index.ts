export type Clinic = 'sandbox' | 'north' | 'south';
export const kinds = ['booked', 'rescheduled', 'cancelled', 'started', 'completed'] as const;
export type Kind = (typeof kinds)[number];

// The integration contract deliberately omits chart text and login identifiers.
export interface BookingTerms {
  optionId: string;
  serviceId: string;
  serviceName: string;
  durationMinutes: 30;
  cents: number;
  currency: 'AUD';
  mode: 'video' | 'phone' | 'in_person';
  location?: { id: string; name: string; address: string; timeZone: string };
}

export interface Fact {
  // Absent on original facts. Only a v2 booking supplies agreed terms.
  schemaVersion?: 2;
  terms?: BookingTerms;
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
