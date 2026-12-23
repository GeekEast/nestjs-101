import assert from 'node:assert/strict';
import test from 'node:test';
import { chronological, dates, slots } from './src/design/schedule.ts';

test('my appointments are ordered by date, then by time across noon', () => {
  const morning = { doctor: 0, day: 0, time: '10:30 am' };
  const afternoon = { ...morning, time: '1:00 pm' };
  const tomorrow = { ...morning, day: 1 };
  assert.deepEqual([tomorrow, afternoon, morning].sort(chronological), [
    morning,
    afternoon,
    tomorrow,
  ]);
});

test('the preview starts tomorrow in Sydney and spans the year boundary', () => {
  const days = dates(new Date('2026-12-30T13:30:00Z'));
  assert.equal(days[0].label, 'Friday, 1 January 2027');
  assert.equal(new Set(days.map((day) => day.label)).size, 21);
});

test('a booked time disappears for the patient across doctors until cancellation', () => {
  const visit = { doctor: 0, day: 0, time: '9:00 am' };
  for (const doctor of [0, 1]) {
    assert.ok(slots(doctor, 0, []).includes(visit.time));
    assert.ok(!slots(doctor, 0, [visit]).includes(visit.time));
    assert.ok(slots(doctor, 3, [visit]).includes(visit.time));
  }
});
