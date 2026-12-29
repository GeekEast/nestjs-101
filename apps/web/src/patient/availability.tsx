import { Button, TextField, Toggle } from '@careflow/ui';
import { ChevronLeft, ChevronRight, Moon, Sun, Sunrise, Check } from 'lucide-react';
import { useState, type Ref } from 'react';
import type { Doctor, Slot, Visit } from './schedule';

const zone = 'Australia/Sydney';
export const day = new Intl.DateTimeFormat('en-AU', {
  timeZone: zone,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
export const time = new Intl.DateTimeFormat('en-AU', {
  timeZone: zone,
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});

// The sprite belongs to the three reserved lab identities, never to list positions.
const portraits = new Map([
  ['doctor', '0%'],
  ['second', '-100%'],
  ['third', '-200%'],
]);

function Portrait({ doctor }: { doctor: Doctor | undefined }) {
  if (!doctor) return null;
  const position = portraits.get(doctor.handle);
  return (
    <span aria-hidden className="clinician-avatar">
      {position ? (
        <img src="/portraits/practitioners.webp" alt="" style={{ left: position }} />
      ) : (
        doctor.name.trim().slice(0, 1)
      )}
    </span>
  );
}

export function Clinician({ doctor }: { doctor: Doctor }) {
  return (
    <>
      <Portrait doctor={doctor} />
      <span className="clinician-info">
        <strong>{doctor.name}</strong>
        <span>{doctor.specialty}</span>
        <small>{doctor.qualification}</small>
        {doctor.languages?.length ? <small>{doctor.languages.join(', ')}</small> : null}
      </span>
    </>
  );
}

export function When({ item }: { item: Slot | Visit }) {
  const start = Date.parse(item.startsAt);
  return (
    <time dateTime={item.startsAt}>
      {day.format(start)} · {time.format(start)}
    </time>
  );
}

// Calendar arithmetic uses Sydney civil days. Adding 24 hours to a real visit
// instant could skip or repeat a date during a daylight saving change.
const civil = new Intl.DateTimeFormat('en-CA', {
  timeZone: zone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const hour = new Intl.DateTimeFormat('en-AU', {
  timeZone: zone,
  hour: 'numeric',
  hourCycle: 'h23',
});
const weekday = new Intl.DateTimeFormat('en-AU', { timeZone: 'UTC', weekday: 'short' });
const month = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'UTC',
  month: 'long',
  year: 'numeric',
});
const shortDate = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
  weekday: 'short',
});
const minute = new Intl.DateTimeFormat('en-AU', {
  timeZone: zone,
  hour: 'numeric',
  minute: '2-digit',
});
const dayMs = 86400000;
export function dayOf(iso: string) {
  const values = Object.fromEntries(
    civil.formatToParts(new Date(iso)).map((v) => [v.type, Number(v.value)]),
  );
  return Date.UTC(values.year, values.month - 1, values.day);
}
export const availableAt = (slot: Slot) => minute.format(Date.parse(slot.startsAt));
export const dateLabel = (value: number) => shortDate.format(value);
export function zoneName(value: number) {
  return time.formatToParts(value).find((part) => part.type === 'timeZoneName')?.value;
}

export function Clinicians({
  doctors,
  recent,
  openings,
  choose,
  disabled,
}: {
  doctors: Map<string, Doctor>;
  recent: Set<string>;
  openings: Slot[];
  choose: (id: string) => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(8);
  const list = [...doctors.values()].filter((d) =>
    d.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const ordered = [
    ...list.filter((d) => recent.has(d.id)),
    ...list.filter((d) => !recent.has(d.id)),
  ];
  return (
    <div className="clinician-options">
      <TextField
        type="search"
        label="Search by clinician name"
        autoComplete="off"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setLimit(8);
        }}
      />
      {!list.length && <p role="status">No matching clinicians. Try another name.</p>}
      {ordered.slice(0, limit).map((doctor, i) => {
        const opening = openings.find((slot) => slot.doctorId === doctor.id);
        const seen = recent.has(doctor.id);
        return (
          <div key={doctor.id}>
            {(i === 0 || seen !== recent.has(ordered[i - 1].id)) && (
              <h3>{seen ? 'Seen before' : 'Clinicians'}</h3>
            )}
            <button
              type="button"
              className="doctor-row"
              disabled={disabled}
              onClick={() => choose(doctor.id)}
            >
              <Clinician doctor={doctor} />
              <span className="doctor-opening">
                {opening ? (
                  <>
                    Next available <When item={opening} />
                  </>
                ) : (
                  'View times'
                )}
              </span>
              <ChevronRight size={18} aria-hidden />
            </button>
          </div>
        );
      })}
      {limit < list.length && (
        <Button variant="ghost" onClick={() => setLimit(limit + 8)}>
          Show more clinicians
        </Button>
      )}
    </div>
  );
}

const periods = [
  ['Morning', Sunrise, 0, 12],
  ['Afternoon', Sun, 12, 17],
  ['Evening', Moon, 17, 24],
] as const;
export function SlotCalendar({
  date,
  slots,
  available,
  occupied,
  doctors,
  choice,
  disabled,
  select,
  firstOpening,
  go,
  paged,
}: {
  date: number;
  slots: Slot[];
  available: Slot[];
  occupied: Set<number>;
  doctors: Map<string, Doctor>;
  choice?: Slot;
  disabled: boolean;
  select: (slot: Slot | undefined, button: HTMLButtonElement) => void;
  firstOpening: Ref<HTMLButtonElement>;
  go: (date: number) => void;
  paged: boolean;
}) {
  const monday = date - ((new Date(date).getUTCDay() + 6) % 7) * dayMs;
  const week = Array.from({ length: 7 }, (_, i) => monday + i * dayMs);
  const row = slots.filter((s) => dayOf(s.startsAt) === date);
  const first = available.find((s) => dayOf(s.startsAt) === date);
  const freeDays = available.map((s) => dayOf(s.startsAt));
  const dates = slots.map((s) => dayOf(s.startsAt));
  const prev = [...dates].reverse().find((d) => d < monday),
    next = dates.find((d) => d > week[6]);
  const later = available.find((s) => dayOf(s.startsAt) > date);
  const earlier = [...available].reverse().find((s) => dayOf(s.startsAt) < date);
  const alternative = later ?? earlier;
  return (
    <>
      <div className="booking-line week-title">
        <h3>
          {month.format(monday) === month.format(week[6])
            ? month.format(date)
            : shortDate.format(monday) +
              ' – ' +
              shortDate.format(week[6]) +
              ' ' +
              new Date(week[6]).getUTCFullYear()}
        </h3>
        <div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous week with times"
            disabled={!prev || disabled}
            onClick={() => prev && go(prev)}
          >
            <ChevronLeft aria-hidden size={17} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next week with times"
            disabled={!next || disabled}
            onClick={() => next && go(next)}
          >
            <ChevronRight aria-hidden size={17} />
          </Button>
        </div>
      </div>
      <div className="booking-days" role="group" aria-label="Sydney dates">
        {week.map((d) => {
          const n = freeDays.filter((x) => x === d).length;
          return (
            <button
              type="button"
              key={d}
              aria-label={dateLabel(d).replace(',', '') + ', ' + n + ' openings shown'}
              aria-pressed={date === d}
              data-free={!!n}
              disabled={disabled}
              onClick={() => go(d)}
            >
              {weekday.format(d)} <strong>{new Date(d).getUTCDate()}</strong>
              <span aria-hidden />
            </button>
          );
        })}
      </div>
      {!freeDays.includes(date) && (
        <div className="no-times" role="status">
          <strong>{paged ? 'No times shown for this day' : 'No available times'}</strong>
          {alternative && (
            <Button
              variant="ghost"
              disabled={disabled}
              onClick={() => go(dayOf(alternative.startsAt))}
            >
              {later ? 'Next opening' : 'Earlier opening'} · <When item={alternative} />
            </Button>
          )}
        </div>
      )}
      {periods.map(([label, Icon, from, to]) => {
        const part = row.filter((s) => {
          const h = Number(hour.format(Date.parse(s.startsAt)));
          return h >= from && h < to;
        });
        if (!part.length) return null;
        return (
          <section className="opening-row" key={label}>
            <h3>
              <Icon size={17} aria-hidden />
              {label}
            </h3>
            <div className="opening-times">
              {part.map((slot) => {
                const start = Date.parse(slot.startsAt),
                  busy = occupied.has(start) || start <= Date.now(),
                  active = choice?.id === slot.id;
                const name = doctors.get(slot.doctorId)?.name;
                const repeated = part.some(
                  (b) =>
                    b.doctorId === slot.doctorId &&
                    b.id !== slot.id &&
                    availableAt(b) === availableAt(slot),
                );
                return (
                  <Toggle
                    key={slot.id}
                    ref={slot.id === first?.id ? firstOpening : undefined}
                    pressed={active}
                    disabled={disabled || busy}
                    onClick={(e) => select(active ? undefined : slot, e.currentTarget)}
                  >
                    <strong>
                      {repeated ? time.format(start) : availableAt(slot)}
                      {busy ? ' · Busy' : ''}
                    </strong>
                    <span>{name}</span>
                    <span className="sr-only">
                      {' '}
                      on {day.format(start)} {zoneName(start)}
                      {busy ? ', already booked' : ''}
                    </span>
                    {active && <Check size={13} aria-hidden />}
                  </Toggle>
                );
              })}
            </div>
          </section>
        );
      })}
    </>
  );
}
