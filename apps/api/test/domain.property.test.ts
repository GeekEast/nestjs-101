import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import type { Fact } from '@careflow/contracts';
import { apply, canReadChart, chartFor, replay } from '../src/appointments/domain';

const booked: Fact = {
  eventId: '1',
  appointmentId: 'visit',
  clinic: 'north',
  patientId: 'p',
  doctorId: 'd',
  slotId: 's',
  kind: 'booked',
  version: 1,
  at: '2030-01-01T00:00:00Z',
  startsAt: '2030-02-01T12:00:00Z',
};

test('[EVT-001] replay matches resuming from every snapshot of a generated legal history', () => {
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.uuid(), { maxLength: 12 }),
      fc.constantFrom('cancelled', 'started', 'completed', 'scheduled'),
      fc.option(fc.integer({ min: 1, max: 50000 }), { nil: undefined }),
      (moves, status, cents) => {
        const history: Fact[] = [
          cents === undefined
            ? booked
            : {
                ...booked,
                schemaVersion: 2,
                terms: {
                  mode: 'phone',
                  serviceId: 'general',
                  serviceName: 'General consultation',
                  optionId: 'phone',
                  durationMinutes: 30,
                  currency: 'AUD',
                  cents,
                },
              },
        ];
        function append(kind: Fact['kind'], slotId = history.at(-1)!.slotId) {
          const version = history.length + 1;
          history.push({ ...booked, slotId, kind, version, eventId: String(version) });
        }
        for (const slot of moves) append('rescheduled', slot);
        if (status === 'cancelled') append('cancelled');
        if (status === 'started' || status === 'completed') append('started');
        if (status === 'completed') append('completed');
        const full = replay(history);
        assert.equal(full.status, status === 'started' ? 'in_progress' : status);
        assert.equal(full.version, history.length);
        assert.equal(full.terms?.cents, cents);
        assert.equal(full.slotId, moves.at(-1) ?? booked.slotId);
        for (let i = 1; i <= history.length; i++) {
          const snapshot = replay(history.slice(0, i));
          assert.deepEqual(history.slice(i).reduce(apply, snapshot), full);
        }
      },
    ),
    { numRuns: 100, seed: 1702 },
  );
});

test('[IAM-002 CLN-003] patient output is independent of internal notes and unpublished drafts', () => {
  fc.assert(
    fc.property(
      fc.string(),
      fc.string(),
      fc.string(),
      fc.constantFrom('scheduled', 'in_progress', 'completed', 'cancelled' as const),
      (notes, summary, followUp, status) => {
        const visit = { ...replay([booked]), status } as ReturnType<typeof replay>;
        const chart = {
          notes,
          summary,
          followUp,
          revision: 3,
          prescription: 'none' as const,
          documents: [],
          extraPrivate: notes,
        };
        const visible = chartFor(
          { id: 'p', clinic: 'north', role: 'patient', claims: [] },
          visit,
          chart,
        );
        assert.deepEqual(visible, {
          notes: '',
          prescription: 'none',
          documents: [],
          ...(status === 'completed' ? { summary, followUp } : {}),
        });
        assert.equal(
          chartFor({ id: 'd', clinic: 'north', role: 'practitioner', claims: [] }, visit, chart)
            .notes,
          notes,
        );
      },
    ),
  );
});

test('[IAM-002] chart reads require the same clinic and the correct relationship for the role', () => {
  const visit = replay([booked]);
  for (const clinic of ['north', 'south', 'sandbox'] as const) {
    for (const role of ['patient', 'practitioner', 'admin', 'receptionist'] as const) {
      for (const id of ['p', 'd', 'stranger']) {
        const expected =
          clinic === 'north' &&
          ((role === 'patient' && id === 'p') || (role === 'practitioner' && id === 'd'));
        assert.equal(canReadChart({ clinic, role, id, claims: [] }, visit), expected);
      }
    }
  }
});
