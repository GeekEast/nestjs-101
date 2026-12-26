export type Point = { latitude: number; longitude: number };
export type Origin = Point & { label: string };

export function kilometres(from: Point, to: Point) {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((to.latitude - from.latitude) * rad) / 2) ** 2 +
    Math.cos(from.latitude * rad) *
      Math.cos(to.latitude * rad) *
      Math.sin(((to.longitude - from.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

// GeoNames AU, ordered by source accuracy. A postcode can cover multiple suburbs.
export function areas(rows: string, query: string): Origin[] {
  const matches: Origin[] = [];
  const parts = query.trim().toLowerCase().replaceAll('’', "'").split(/[ ,]+/);
  for (const row of rows.split('\n')) {
    if (!row) continue;
    const [name, state, postcode, latitude, longitude] = row.split('\t');
    const label = name + ', ' + state + ' ' + postcode;
    const words = label.toLowerCase().split(/[ ,]+/);
    if (parts.every((part) => words.some((word) => word.startsWith(part)))) {
      matches.push({ label, latitude: Number(latitude), longitude: Number(longitude) });
    }
  }
  return matches;
}

const localDay = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney' });
export function isToday(next: string | null, now: number) {
  return (
    !!next && Date.parse(next) > now && localDay.format(new Date(next)) === localDay.format(now)
  );
}
