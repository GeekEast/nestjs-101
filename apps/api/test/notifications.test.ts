import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { due, offsets } from '../src/notifications/timing';
import { envelope } from '../src/notifications/mailpit';

test('reminder windows never overlap, catch up after a missed deadline or fire after cancellation', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 4 * offsets.day }),
      fc.integer({ min: -1, max: 4 * offsets.day }),
      fc.boolean(),
      (lead, remaining, cancelled) => {
        const startsAt = 5 * offsets.day;
        const p = {
          kind: cancelled ? ('cancelled' as const) : ('rescheduled' as const),
          changedAt: startsAt - lead,
          startsAt,
        };
        const active = (['day', 'soon'] as const).filter((k) =>
          due(p, k, startsAt - remaining),
        );
        assert.ok(active.length <= 1);
        if (cancelled || remaining <= 0 || remaining > lead || remaining > offsets.day)
          assert.deepEqual(active, []);
        for (const k of active) assert.ok(lead > offsets[k] && remaining <= offsets[k]);
      },
    ),
    { numRuns: 500 },
  );
  for (const k of ['day', 'soon'] as const) {
    const p = { kind: 'booked' as const, startsAt: offsets[k] + 1, changedAt: 0 };
    assert.equal(due(p, k, 0), false);
    assert.equal(due(p, k, 1), true);
    assert.equal(due({ ...p, changedAt: 1 }, k, 1), false);
  }
});
test('Mailpit captures only a synthetic address and a Sydney time in both formats', () => {
  const m = envelope('receipt', 'synthetic', 'rescheduled', new Date('2030-01-08T00:00:00Z'));
  assert.equal(m.To[0].Email, 'synthetic@example.invalid');
  for (const part of [m.HTML, m.Text]) {
    assert.match(part, /11:00/);
    assert.match(part, /simulated email/);
    assert.ok(!part.includes('synthetic'));
  }
});
