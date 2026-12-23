export const doctors = [
  { name: 'Dr Mia Chen', languages: 'English, Mandarin' },
  { name: 'Dr Arjun Patel', languages: 'English, Hindi' },
  { name: 'Dr Isla Bennett', languages: 'English, French' },
];

export interface Visit {
  doctor: number;
  day: number;
  time: string;
}

// Synthetic calendar dates only. Keep the wall-clock labels independent of the viewer's timezone.
export function dates(now: Date) {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Australia/Sydney' }).format(now);
  const start = Date.parse(date + 'T00:00:00Z');
  return Array.from({ length: 21 }, (_, i) => {
    const d = new Date(start + (i + 1) * 86400000);
    const format = (options: Intl.DateTimeFormatOptions) =>
      d.toLocaleDateString('en-AU', { timeZone: 'UTC', ...options });
    return {
      label: format({ dateStyle: 'full' }),
      month: format({ month: 'long', year: 'numeric' }),
      shortMonth: format({ month: 'short' }),
      weekday: format({ weekday: 'short' }),
      number: d.getUTCDate(),
    };
  });
}

const times = [
  '9:00 am',
  '9:30 am',
  '10:00 am',
  '10:30 am',
  '11:00 am',
  '11:30 am',
  '1:00 pm',
  '1:30 pm',
  '2:00 pm',
  '2:30 pm',
  '3:00 pm',
  '3:30 pm',
];

export function chronological(a: Visit, b: Visit) {
  return a.day - b.day || times.indexOf(a.time) - times.indexOf(b.time);
}

export function slots(doctor: number, day: number, visits: Visit[]) {
  return times.filter(
    (time, index) =>
      (index + day + doctor) % 3 !== 2 &&
      !visits.some((visit) => visit.day === day && visit.time === time),
  );
}
