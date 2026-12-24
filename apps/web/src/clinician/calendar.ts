const timeZone = 'Australia/Sydney';
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone });
const clock = new Intl.DateTimeFormat('en-AU', {
  timeZone,
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});
const label = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
export const localDate = (instant: number) => calendar.format(instant);
export const timeLabel = (value: string) => clock.format(Date.parse(value));
export const dateLabel = (value: string) => label.format(Date.parse(value));
const dayMs = 86400000;
export const shift = (date: string, days: number) =>
  new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
export function monday(date: string) {
  return shift(date, -((new Date(date).getUTCDay() + 6) % 7));
}
// Walk real instants around Sydney midnight. Skipped wall times never appear,
// and the repeated hour has two distinct offsets and UTC values.
export function boundaries(date: string) {
  const start = Date.parse(date) - 12 * 3600000;
  const result: string[] = [];
  for (let i = 0; i <= 54; i++) {
    const ms = start + i * 1800000;
    if (localDate(ms) < date) continue;
    result.push(new Date(ms).toISOString().replace('.000Z', 'Z'));
    if (localDate(ms) > date) break;
  }
  return result;
}

const wall = new Intl.DateTimeFormat('en-AU', {
  timeZone,
  hour: 'numeric',
  minute: '2-digit',
});

// Align by Sydney wall time. A normal Monday supplies rows even in a short
// spring week. In autumn use Sunday's longer timeline, including both 2 ams.
export function weekAxis(from: string, starts: string[]) {
  const sunday = boundaries(shift(from, 6));
  const ticks = (sunday.length > 49 ? sunday : boundaries(from)).slice(0, -1);
  const labels = ticks.map((t) => wall.format(Date.parse(t)));
  const rows = new Map<number, number>();
  for (const start of starts) {
    const instant = Date.parse(start);
    const label = wall.format(instant);
    const first = labels.indexOf(label);
    const last = labels.lastIndexOf(label);
    rows.set(instant, first !== last && Date.parse(ticks[last]) === instant ? last : first);
  }
  // Count back from midnight so the default 09:00–17:00 range is independent
  // of locale-specific clock text and of the extra hour earlier in the day.
  const low = Math.min(ticks.length - 15 * 2, ...rows.values());
  const high = Math.max(ticks.length - 7 * 2 - 1, ...rows.values());
  return {
    times: labels
      .slice(low, high + 1)
      .map((label, i) =>
        labels.indexOf(label) === labels.lastIndexOf(label) ? label : timeLabel(ticks[low + i]),
      ),
    row: (start: string) => (rows.get(Date.parse(start)) ?? low) - low + 2,
  };
}
