import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  Choice,
  ChoiceGroup,
  Skeleton,
  Toggle,
} from '@careflow/ui';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CalendarClock,
  Clock3,
  RefreshCw,
  UsersRound,
} from 'lucide-react';
import { Hills } from '../design/art';
import { clinics, type Session } from './identity';
import {
  changeAppointment,
  pageSize,
  schedule,
  SessionChanged,
  type Change,
  type Doctor,
  type Slot,
  type Visit,
} from './schedule';
import './appointments.css';

const zone = 'Australia/Sydney';
const day = new Intl.DateTimeFormat('en-AU', {
  timeZone: zone,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const time = new Intl.DateTimeFormat('en-AU', {
  timeZone: zone,
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});
type Schedule = Awaited<ReturnType<typeof schedule>>;
type Filter = { doctorId: string; offset: number; moving?: Visit };
type Message = { tone: 'warning' | 'success'; text: string };

function groups(slots: Slot[]) {
  const result = new Map<string, Slot[]>();
  for (const slot of slots) {
    const key = day.format(Date.parse(slot.startsAt));
    const row = result.get(key) ?? [];
    row.push(slot);
    result.set(key, row);
  }
  return [...result.values()];
}

// The sprite belongs to the three reserved lab identities, never to list positions.
const portraits = new Map([
  ['doctor', '0%'],
  ['second', '-100%'],
  ['third', '-200%'],
]);

function Clinician({ doctor }: { doctor: Doctor }) {
  const position = portraits.get(doctor.handle);
  return (
    <>
      <span aria-hidden className="clinician-avatar">
        {position ? (
          <img src="/portraits/practitioners.webp" alt="" style={{ left: position }} />
        ) : (
          doctor.name.trim().slice(0, 1)
        )}
      </span>
      <span className="clinician-info">
        <strong>{doctor.name}</strong>
        <span>{doctor.specialty}</span>
        <small>{doctor.qualification}</small>
        {doctor.languages?.length ? <small>{doctor.languages.join(', ')}</small> : null}
      </span>
    </>
  );
}

function When({ item }: { item: Slot | Visit }) {
  const start = Date.parse(item.startsAt);
  return (
    <time dateTime={item.startsAt}>
      {day.format(start)} · {time.format(start)}
    </time>
  );
}

export function Appointments({ patient, recheck }: { patient: Session; recheck: () => void }) {
  const [filter, setFilter] = useState<Filter>({ doctorId: '', offset: 0 });
  const { moving } = filter;
  const [data, setData] = useState<Schedule>();
  const [loading, setLoading] = useState(true);
  const [choice, choose] = useState<Slot>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Message>();
  const busy = useRef(false);
  const active = useRef(false);
  const status = useRef<HTMLDivElement>(null);

  useEffect(() => {
    active.current = true;
    const controller = new AbortController();
    schedule(patient, filter.doctorId, filter.offset, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (
          moving &&
          !result.visits.some((v) => v.id === moving.id && v.version === moving.version)
        ) {
          setNotice({
            tone: 'warning',
            text: 'This appointment has changed. Check the latest time in My appointments.',
          });
          setFilter({ doctorId: moving.doctorId, offset: 0 });
          return;
        }
        setData(result);
        setLoading(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof SessionChanged) recheck();
        else setFailed(true);
      });
    return () => {
      active.current = false;
      controller.abort();
    };
  }, [patient, filter, moving, recheck]);

  function load(next: Filter) {
    choose(undefined);
    setFailed(false);
    setLoading(true);
    setFilter(next);
  }

  function refresh(doctorId = filter.doctorId, offset = 0) {
    load({ doctorId, offset, moving });
  }

  function changeMode(visit?: Visit) {
    setNotice(undefined);
    load({ doctorId: visit?.doctorId ?? filter.doctorId, offset: 0, moving: visit });
    status.current?.focus();
    status.current?.scrollIntoView({ block: 'start' });
  }

  async function submit(change: Change) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setNotice(undefined);
    const booking = 'book' in change;
    try {
      const outcome = await changeAppointment(patient, change);
      if (!active.current) return;
      if (outcome === 'conflict')
        setNotice({
          tone: 'warning',
          text:
            'move' in change
              ? 'The appointment or the new time has changed. Check My appointments before trying again.'
              : booking
                ? 'That time is no longer available. Check your appointments or choose another time.'
                : 'This appointment has changed. Check your updated schedule.',
        });
      else
        setNotice({
          tone: 'success',
          text:
            'move' in change
              ? 'Appointment rescheduled.'
              : booking
                ? 'Appointment booked.'
                : 'Appointment cancelled.',
        });
    } catch (error) {
      if (!active.current) return;
      if (error instanceof SessionChanged) {
        recheck();
        return;
      }
      setNotice({
        tone: 'warning',
        text: 'We could not confirm the change. Check My appointments before trying again.',
      });
    } finally {
      busy.current = false;
      if (active.current) setSaving(false);
    }
    // The server may have committed even when the response was lost. Never replay a write.
    load({ doctorId: filter.doctorId, offset: 0 });
    status.current?.focus();
  }

  const name = (item: Slot | Visit) => data?.directory.get(item.doctorId)?.name;
  const occupied = new Set(data?.visits.map((v) => Date.parse(v.startsAt)));
  const earliest = data?.slots.find((slot) => !occupied.has(Date.parse(slot.startsAt)));
  return (
    <main className="patient-schedule">
      <div className="booking-intro">
        <div>
          <a href={'?clinic=' + patient.clinic}>
            <ArrowLeft size={16} aria-hidden />
            Your account
          </a>
          <h1 className="cf-title">{moving ? 'Reschedule' : 'Appointments'}</h1>
          <p>{clinics[patient.clinic]} · Sydney time · 30 minutes per visit</p>
        </div>
        <Hills />
      </div>
      <div ref={status} tabIndex={-1} className="booking-status">
        {saving ? (
          <Alert>Updating your appointments…</Alert>
        ) : (
          notice && <Alert tone={notice.tone}>{notice.text}</Alert>
        )}
        {moving && (
          <section className="move-summary" aria-label="Current appointment">
            <span className="move-icon">
              <CalendarClock aria-hidden size={25} />
            </span>
            <div>
              <strong>Current appointment · {name(moving)}</strong>
              <When item={moving} />
              <p>We'll keep this time until you confirm a new one.</p>
            </div>
            <Button variant="secondary" disabled={saving} onClick={() => changeMode()}>
              Keep current time
            </Button>
          </section>
        )}
      </div>
      {data && !failed && !moving && (
        <section className="clinician-picker" aria-labelledby="clinician-title">
          <h2 id="clinician-title" className="cf-heading">
            Choose a clinician
          </h2>
          <ChoiceGroup
            className="clinician-options"
            aria-labelledby="clinician-title"
            value={filter.doctorId || 'any'}
            disabled={saving}
            onValueChange={(id) => {
              setNotice(undefined);
              refresh(id === 'any' ? '' : id);
            }}
          >
            <Choice value="any">
              <span className="clinician-avatar" aria-hidden>
                <UsersRound size={24} />
              </span>
              <span className="clinician-info">
                <strong>Any available clinician</strong>
                <span>See the earliest times across the clinic</span>
              </span>
            </Choice>
            {[...data.directory.values()].map((doctor) => (
              <Choice key={doctor.id} value={doctor.id}>
                <Clinician doctor={doctor} />
              </Choice>
            ))}
          </ChoiceGroup>
        </section>
      )}
      {failed ? (
        <Card className="booking-failed">
          <Alert tone="danger">We could not load your clinic schedule.</Alert>
          <Button onClick={() => refresh()}>Try again</Button>
        </Card>
      ) : !data || loading ? (
        <Skeleton label="Loading appointments" />
      ) : (
        <div className="booking-layout">
          <a className="schedule-jump" href="#my-visits">
            My appointments ({data.visits.length}) <ArrowRight size={16} aria-hidden />
          </a>
          <Card className="opening-card" aria-labelledby="book-title">
            <div className="booking-line">
              <h2 id="book-title" className="cf-heading">
                {moving ? 'Choose a new time' : 'Choose a time'}
              </h2>
              <Button
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  setNotice(undefined);
                  refresh();
                }}
              >
                <RefreshCw size={16} aria-hidden /> Refresh
              </Button>
            </div>
            {earliest && !filter.offset && (
              <div className="first-opening">
                <div>
                  <strong>Next available · {name(earliest)}</strong>
                  <When item={earliest} />
                </div>
                <Button
                  variant="secondary"
                  disabled={saving}
                  onClick={() => {
                    choose(earliest);
                    setNotice(undefined);
                  }}
                >
                  {choice?.id === earliest.id ? 'Selected' : 'Select earliest'}
                </Button>
              </div>
            )}
            {data.slots.length === 0 && (
              <div className="no-times">
                <Clock3 aria-hidden size={25} />
                <strong>No available times</strong>
                <p>
                  {filter.offset
                    ? 'Return to earlier times.'
                    : moving
                      ? 'Your appointment is still booked. Check back later for more times with this clinician.'
                      : filter.doctorId
                        ? 'Try another clinician or check back later.'
                        : 'Your clinic has no published openings right now. Check back later.'}
                </p>
              </div>
            )}
            {groups(data.slots).map((row) => {
              const first = row[0];
              const label = day.format(Date.parse(first.startsAt));
              return (
                <div key={first.id} className="opening-row">
                  <h3>{label}</h3>
                  <div className="opening-times">
                    {row.map((slot) => {
                      const start = Date.parse(slot.startsAt);
                      const taken = occupied.has(start);
                      return (
                        <Toggle
                          key={slot.id}
                          aria-label={
                            time.format(start) +
                            ' on ' +
                            label +
                            ' with ' +
                            name(slot) +
                            (taken ? ', already booked' : '')
                          }
                          pressed={choice?.id === slot.id}
                          disabled={saving || taken}
                          onClick={() => {
                            choose(choice?.id === slot.id ? undefined : slot);
                            setNotice(undefined);
                          }}
                        >
                          <strong>
                            {time.format(start)}
                            {taken ? ' · Busy' : ''}
                          </strong>
                          <span>{name(slot)}</span>
                        </Toggle>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {(filter.offset > 0 || data.more) && (
              <div className="booking-line">
                <Button
                  variant="ghost"
                  disabled={saving || !filter.offset}
                  onClick={() => refresh(filter.doctorId, filter.offset - pageSize)}
                >
                  Earlier times
                </Button>
                <Button
                  variant="ghost"
                  disabled={saving || !data.more || filter.offset + pageSize > 10000}
                  onClick={() => refresh(filter.doctorId, filter.offset + pageSize)}
                >
                  Later times
                </Button>
              </div>
            )}
            {data.slots.length > 0 && (
              <div className="booking-line booking-review">
                <div aria-live="polite">
                  {choice ? (
                    <>
                      <strong>{name(choice)}</strong>
                      <When item={choice} />
                    </>
                  ) : (
                    'Choose a time to continue'
                  )}
                </div>
                <Dialog
                  trigger={
                    <Button disabled={!choice || saving}>
                      {moving ? 'Review change' : 'Review booking'}{' '}
                      <ArrowRight size={17} aria-hidden />
                    </Button>
                  }
                  title={moving ? 'Review your change' : 'Review your booking'}
                  description={
                    moving
                      ? 'Your clinician stays the same. Confirming releases your current time.'
                      : 'Book a 30-minute visit at ' +
                        clinics[patient.clinic] +
                        ' for ' +
                        patient.name +
                        '?'
                  }
                  confirm={moving ? 'Confirm reschedule' : 'Confirm booking'}
                  cancel="Change selection"
                  onConfirm={() => {
                    if (choice)
                      void submit(moving ? { move: moving, to: choice } : { book: choice });
                  }}
                >
                  {choice && (
                    <div className="visit-details">
                      <strong>{name(choice)}</strong>
                      {moving ? (
                        <div className="move-comparison">
                          <div>
                            <span>Current time</span>
                            <When item={moving} />
                          </div>
                          <div>
                            <span>New time</span>
                            <When item={choice} />
                          </div>
                        </div>
                      ) : (
                        <When item={choice} />
                      )}
                    </div>
                  )}
                </Dialog>
              </div>
            )}
          </Card>
          <Card
            id="my-visits"
            tabIndex={-1}
            className="scheduled-card"
            aria-labelledby="visits-title"
          >
            <h2 id="visits-title" className="cf-heading">
              My appointments
            </h2>
            {!data.visits.length && (
              <div className="no-times">
                <CalendarDays aria-hidden size={30} />
                <p>No scheduled appointments.</p>
              </div>
            )}
            {data.visits.map((visit) => (
              <div className="scheduled-visit" key={visit.id}>
                {moving?.id === visit.id ? (
                  <Badge>Changing time</Badge>
                ) : (
                  <Badge tone="success">Scheduled</Badge>
                )}
                <strong>{name(visit)}</strong>
                <When item={visit} />
                {!moving && (
                  <>
                    {Date.parse(visit.startsAt) > Date.now() && (
                      <Button disabled={saving} onClick={() => changeMode(visit)}>
                        <CalendarClock size={17} aria-hidden /> Reschedule
                      </Button>
                    )}
                    <Dialog
                      destructive
                      trigger={
                        <Button variant="secondary" disabled={saving}>
                          Cancel appointment
                        </Button>
                      }
                      title="Cancel this appointment?"
                      description="This will release the time for another patient."
                      confirm="Yes, cancel appointment"
                      cancel="Keep appointment"
                      onConfirm={() => void submit({ cancel: visit })}
                    >
                      <div className="visit-details">
                        <strong>{name(visit)}</strong>
                        <When item={visit} />
                      </div>
                    </Dialog>
                  </>
                )}
              </div>
            ))}
          </Card>
        </div>
      )}
    </main>
  );
}
