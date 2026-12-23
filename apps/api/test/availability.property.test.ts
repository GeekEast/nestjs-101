import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as fc from 'fast-check';
import { splitRange } from '../src/availability';

test('every Sydney range covers exactly the requested half hours, including both clock changes', () => {
  // UTC instants of local midnight on a long, short and ordinary day.
  const days = [
    ['2099-04-04T13:00:00Z', 50],
    ['2099-10-03T14:00:00Z', 46],
    ['2099-06-09T14:00:00Z', 48],
  ] as const;
  for (const [midnight, size] of days) {
    const instant = (n: number) =>
      new Date(Date.parse(midnight) + n * 1800000).toISOString().replace('.000Z', 'Z');
    const range = (a: number, b: number) =>
      splitRange({ startsAt: instant(a), endsAt: instant(b) });
    assert.equal(range(0, size).length, size);
    assert.throws(() => range(0, size + 1));
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: size - 1 }),
        fc.integer({ min: 1, max: size }),
        (start, count) => {
          const end = Math.min(start + count, size);
          const slots = range(start, end);
          assert.equal(new Set(slots.map(Number)).size, end - start);
          assert.equal(+slots[0], Date.parse(instant(start)));
          assert.equal(+slots.at(-1)! + 1800000, Date.parse(instant(end)));
          for (let i = 1; i < slots.length; i++)
            assert.equal(+slots[i] - +slots[i - 1], 1800000);
        },
      ),
    );
  }
});
