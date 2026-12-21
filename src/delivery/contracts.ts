import { isUUID } from 'class-validator';
import { Clinic, Fact, kinds } from '../appointments/domain';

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
export function validEvent(input: unknown): input is Fact {
  if (!input || typeof input !== 'object') return false;
  const e = input as Fact;
  return (
    ['north', 'south', 'sandbox'].includes(e.clinic) &&
    [e.appointmentId, e.eventId, e.slotId, e.patientId, e.doctorId].every((id) => isUUID(id)) &&
    Number.isSafeInteger(e.version) &&
    e.version > 0 &&
    kinds.includes(e.kind) &&
    Number.isFinite(Date.parse(e.at)) &&
    Number.isFinite(Date.parse(e.startsAt))
  );
}
