import { isUUID } from 'class-validator';
import { Fact, kinds } from '@careflow/contracts';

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
