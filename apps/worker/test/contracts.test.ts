import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { type Fact, kinds } from '@careflow/contracts';
import { validEvent } from '../src/validate';

test('worker accepts the shared appointment envelope and rejects malformed broker input', () => {
  const event: Fact = {
    clinic: 'north',
    eventId: randomUUID(),
    appointmentId: randomUUID(),
    patientId: randomUUID(),
    doctorId: randomUUID(),
    slotId: randomUUID(),
    version: 1,
    kind: 'booked',
    at: '2030-05-01T08:00:00Z',
    startsAt: '2030-05-03T09:30:00Z',
  };
  for (const kind of kinds) assert.ok(validEvent({ ...event, kind }));
  for (const invalid of [
    null,
    { ...event, kind: 'unknown' },
    { ...event, patientId: undefined },
    { ...event, version: 0 },
    { ...event, clinic: 'other' },
    { ...event, startsAt: 'invalid' },
  ]) {
    assert.equal(validEvent(invalid), false);
  }
});
