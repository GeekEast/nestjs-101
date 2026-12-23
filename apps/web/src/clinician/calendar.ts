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
