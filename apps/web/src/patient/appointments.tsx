import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Dialog,
  Choice,
  ChoiceGroup,
  Skeleton,
  Toggle,
} from '@careflow/ui';
import {
  ChevronDown,
  ArrowRight,
  CalendarClock,
  Clock3,
  RefreshCw,
  UsersRound,
} from 'lucide-react';
import { clinics, type Session } from './identity';
import { BookingOptions, VisitTerms, titles, fee } from '../booking';
import { PatientPreparation } from '../visits/intake';
import { RoomLink, roomUrl } from '../room/room';
import { createApiClient } from '@careflow/api-client';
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
import { PracticePicker } from './practice-picker';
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
type Filter = { doctorId: string; offset: number; optionId?: string; moving?: Visit };
type Message = { tone: 'warning' | 'success'; text: string; visit?: Visit };

function reconcile(change: Change, visits: Visit[]): Message {
  // Absence from the scheduled list alone cannot prove a cancellation.
  if (!('cancel' in change)) {
    const target = 'book' in change ? change.book : change.to;
    const visit = visits.find(
      (v) =>
        v.slotId === target.id &&
        v.doctorId === target.doctorId &&
        Date.parse(v.startsAt) === Date.parse(target.startsAt) &&
        ('book' in change
          ? v.terms?.optionId === change.option?.id
          : v.id === change.move.id && v.version === change.move.version + 1),
    );
    if (visit)
      return {
        tone: 'success',
        text: 'book' in change ? 'Appointment booked.' : 'Appointment rescheduled.',
        visit,
      };
  }
  return {
    tone: 'warning',
    text: 'We could not confirm the change. Your latest schedule is shown below.',
  };
}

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

function Clinician({ doctor }: { doctor: Doctor }) {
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

function When({ item }: { item: Slot | Visit }) {
  const start = Date.parse(item.startsAt);
  return (
    <time dateTime={item.startsAt}>
      {day.format(start)} · {time.format(start)}
    </time>
  );
}

export function Appointments({
  patient,
  checking,
  recheck,
}: {
  patient: Session;
  checking: boolean;
  recheck: () => void;
}) {
  const [filter, setFilter] = useState<Filter>(() => {
    const id = new URLSearchParams(location.search).get('doctorId') ?? '';
    return {
      optionId: new URLSearchParams(location.search).get('optionId') ?? undefined,
      doctorId: /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? id : '',
      offset: 0,
    };
  });
  const { moving } = filter;
  const [snapshot, setSnapshot] = useState<{ owner: Session; data: Schedule }>();
  const data = snapshot?.owner === patient ? snapshot.data : undefined;
  const [reviewing, setReviewing] = useState(false);
  const [expanded, setExpanded] = useState<boolean>();
  const [uncertain, setUncertain] = useState<Change>();
  const [retry, setRetry] = useState(0);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const selectedButton = useRef<HTMLButtonElement | null>(null);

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
    return () => {
      active.current = false;
    };
  }, []);

  useEffect(() => {
    if (checking) return;
    const controller = new AbortController();
    schedule(
      patient,
      filter.doctorId,
      filter.offset,
      controller.signal,
      filter.optionId,
      moving,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        setFailed(false);
        if (
          notice?.visit &&
          !result.visits.some(
            (v) => v.id === notice.visit?.id && v.version === notice.visit.version,
          )
        ) {
          setNotice({
            tone: 'warning',
            text: 'This appointment has changed. Check the latest schedule.',
          });
        }
        if (uncertain) {
          const resultNotice = reconcile(uncertain, result.visits);
          setNotice(resultNotice);
          if (resultNotice.tone === 'success') setUncertain(undefined);
        }
        if (
          moving &&
          !result.visits.some((v) => v.id === moving.id && v.version === moving.version)
        ) {
          setNotice({
            tone: 'warning',
            text: 'This appointment has changed. Check the latest time below.',
          });
          choose(undefined);
          setReviewing(false);
          setFilter({ doctorId: moving.doctorId, offset: 0 });
          return;
        }
        if (
          choice &&
          (data?.selected?.quote !== result.selected?.quote ||
            !result.slots.some(
              (slot) =>
                slot.id === choice.id &&
                slot.startsAt === choice.startsAt &&
                slot.doctorId === choice.doctorId &&
                Date.parse(slot.startsAt) > Date.now(),
            ) ||
            result.visits.some((v) => Date.parse(v.startsAt) === Date.parse(choice.startsAt)))
        ) {
          choose(undefined);
          setReviewing(false);
          setNotice({
            tone: 'warning',
            text:
              data?.selected?.quote !== result.selected?.quote
                ? 'Your visit details changed. Review the updated options before choosing a time.'
                : 'Your selected time is no longer available. Choose another time.',
          });
        }
        setSnapshot({ owner: patient, data: result });
        setLoading(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof SessionChanged) recheck();
        else setFailed(true);
      });
    return () => {
      controller.abort();
    };
  }, [patient, filter, moving, recheck, checking, retry]);

  function select(slot: Slot | undefined, button: HTMLButtonElement) {
    selectedButton.current = button;
    if (slot)
      requestAnimationFrame(() => {
        const dock = reviewButton.current?.closest('.booking-review');
        if (dock && button.getBoundingClientRect().bottom > dock.getBoundingClientRect().top)
          button.scrollIntoView({ block: 'center' });
      });
    choose(slot);
    setNotice(undefined);
    setUncertain(undefined);
  }

  function retryRead() {
    setFailed(false);
    setLoading(true);
    setRetry((n) => n + 1);
  }

  function load(next: Filter) {
    choose(undefined);
    setReviewing(false);
    setFailed(false);
    setLoading(true);
    setFilter(next);
  }

  function chooseOption(optionId: string) {
    setNotice(undefined);
    setUncertain(undefined);
    load({ optionId, doctorId: filter.doctorId, offset: 0 });
  }

  function refresh(doctorId = filter.doctorId, offset = 0) {
    setUncertain(undefined);
    load({ doctorId, offset, moving, optionId: filter.optionId });
  }

  function changeMode(visit?: Visit) {
    setNotice(undefined);
    setUncertain(undefined);
    load({
      optionId: visit?.terms?.optionId ?? filter.optionId,
      doctorId: visit?.doctorId ?? filter.doctorId,
      offset: 0,
      moving: visit,
    });
    status.current?.focus();
    status.current?.scrollIntoView({ block: 'start' });
  }

  async function checkIn(visit: Visit) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setNotice(undefined);
    try {
      const { response } = await createApiClient('patient').POST(
        '/appointments/{id}/check-in',
        {
          params: { header: { 'x-clinic': patient.clinic }, path: { id: visit.id } },
          body: { expectedVersion: visit.version },
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!active.current) return;
      if (response.ok) {
        location.assign(roomUrl());
        return;
      }
      if ([401, 403].includes(response.status)) {
        recheck();
        return;
      }
      setNotice({
        tone: 'warning',
        text: 'Check your waiting room and updated appointment before checking in again.',
      });
    } catch {
      if (!active.current) return;
      setNotice({
        tone: 'warning',
        text: 'Check-in could not be confirmed. Open the waiting room to check your status.',
      });
    } finally {
      busy.current = false;
      if (active.current) setSaving(false);
    }
    refresh();
    status.current?.focus();
  }

  async function submit(change: Change) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setNotice(undefined);
    setUncertain(undefined);
    const booking = 'book' in change;
    try {
      const outcome = await changeAppointment(patient, change);
      if (!active.current) return;
      if (outcome === 'quote')
        setNotice({
          tone: 'warning',
          text: 'The visit details or fee changed. Review the updated options before booking.',
        });
      else if (outcome === 'conflict')
        setNotice({
          tone: 'warning',
          text:
            'move' in change
              ? 'The appointment or the new time has changed. Check your appointments before trying again.'
              : booking
                ? 'That time is no longer available. Check the latest fee and times before trying again.'
                : 'This appointment has changed. Check your updated schedule.',
        });
      else
        setNotice({
          tone: 'success',
          visit: 'cancel' in change ? undefined : outcome,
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
      setUncertain(change);
    } finally {
      busy.current = false;
      if (active.current) setSaving(false);
    }
    // The server may have committed even when the response was lost. Never replay a write.
    load({ optionId: filter.optionId, doctorId: filter.doctorId, offset: 0 });
    status.current?.focus();
    status.current?.scrollIntoView({ block: 'start' });
  }

  if (checking)
    return (
      <main className="patient-schedule">
        <Skeleton label="Checking your session" />
      </main>
    );
  const name = (item: Slot | Visit) => data?.directory.get(item.doctorId)?.name;
  const occupied = new Set(data?.visits.map((v) => Date.parse(v.startsAt)));
  const earliest = data?.slots.find((slot) => !occupied.has(Date.parse(slot.startsAt)));
  const selected = data?.selected;
  const service = data?.services?.find((s) => s.options.some((o) => o.id === selected?.id));
  // Keep the current option and its layout together until its replacement is ready.
  const switchingOption =
    loading && !moving && !!selected && !!filter.optionId && filter.optionId !== selected.id;
  const showOpenings = !loading || switchingOption;
  const hasVisits = !!data?.visits.length && !moving;
  const next = data?.visits.find((visit) => Date.parse(visit.startsAt) > Date.now());
  return (
    <main className="patient-schedule">
      {!hasVisits && (
        <div className="booking-intro">
          <h1 className="cf-title">{moving ? 'Reschedule' : 'Welcome, ' + patient.name}</h1>
          {!moving && <RoomLink />}
          <p>Sydney time · 30-minute visits</p>
        </div>
      )}
      <div ref={status} tabIndex={-1} className="booking-status">
        {saving ? (
          <Alert>Updating your appointments…</Alert>
        ) : uncertain && loading ? (
          <Alert>Checking the latest appointment details…</Alert>
        ) : (
          notice && (
            <Alert tone={notice.tone}>
              <div>
                <span>{notice.text}</span>
                {notice.visit && data && !loading && (
                  <div>
                    {name(notice.visit)} · <When item={notice.visit} />
                  </div>
                )}
              </div>
              {uncertain && !failed && (
                <Button variant="secondary" onClick={retryRead}>
                  Check again
                </Button>
              )}
            </Alert>
          )
        )}
        {moving && data && (
          <section className="move-summary" aria-label="Current appointment">
            <span className="move-icon">
              <CalendarClock aria-hidden size={25} />
            </span>
            <div>
              <strong>Current appointment · {name(moving)}</strong>
              <When item={moving} />
              <VisitTerms terms={moving.terms} />
              <p>We'll keep this time until you confirm a new one.</p>
            </div>
            <Button variant="secondary" disabled={saving} onClick={() => changeMode()}>
              Keep current time
            </Button>
          </section>
        )}
      </div>
      {failed ? (
        <Card className="booking-failed">
          <Alert tone="danger">
            {uncertain
              ? 'We could not confirm the change or load your schedule. Check again before retrying.'
              : 'We could not load your clinic schedule.'}
          </Alert>
          <Button onClick={retryRead}>{uncertain ? 'Check again' : 'Try again'}</Button>
        </Card>
      ) : !data ? (
        <Skeleton label="Loading appointments" />
      ) : (
        <div className="booking-layout">
          {hasVisits && (
            <section
              id="my-visits"
              tabIndex={-1}
              className="scheduled-card"
              aria-labelledby="visits-title"
            >
              <div className="booking-line room-heading">
                <h1 id="visits-title" className="cf-title">
                  {next ? 'Next appointment' : 'My appointments'}
                </h1>
                <RoomLink />
              </div>
              {data.visits.map((visit) => {
                const doctor = data.directory.get(visit.doctorId);
                const start = Date.parse(visit.startsAt);
                return (
                  <div className="scheduled-visit" key={visit.id} data-next={visit === next}>
                    <div>
                      <time dateTime={visit.startsAt}>
                        <strong>
                          {day.format(start) === day.format(Date.now()) && 'Today, '}
                          {time.format(start)}
                        </strong>
                        <span>{day.format(start)} · 30 minutes · Sydney time</span>
                      </time>
                      <VisitTerms terms={visit.terms} />
                    </div>
                    <div className="visit-doctor">
                      {doctor && <Clinician doctor={doctor} />}
                    </div>
                    <div className="visit-actions">
                      {visit.terms?.location ? (
                        <Dialog
                          trigger={
                            <Button disabled={saving || loading}>Check in at practice</Button>
                          }
                          title={'Are you at ' + visit.terms.location.name + '?'}
                          description="Check in only after you arrive. Your clinician will see you in the waiting room."
                          confirm="Yes, I’m here"
                          cancel="Not yet"
                          onConfirm={() => void checkIn(visit)}
                        >
                          <VisitTerms terms={visit.terms} />
                        </Dialog>
                      ) : (
                        <Button
                          disabled={saving || loading}
                          onClick={() => void checkIn(visit)}
                        >
                          Check in
                        </Button>
                      )}
                      {Date.parse(visit.startsAt) > Date.now() && (
                        <Button
                          variant="secondary"
                          disabled={saving || loading}
                          onClick={() => changeMode(visit)}
                        >
                          <CalendarClock size={17} aria-hidden /> Reschedule
                        </Button>
                      )}
                      <Dialog
                        destructive
                        trigger={
                          <Button variant="ghost" disabled={saving || loading}>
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
                    </div>
                    <PatientPreparation
                      member={patient}
                      visit={visit}
                      recheck={recheck}
                      disabled={saving || loading}
                    />
                  </div>
                );
              })}
            </section>
          )}
          <section
            className="opening-card"
            aria-labelledby="book-title"
            onKeyDown={(e) => {
              if (
                e.key === 'Tab' &&
                !e.shiftKey &&
                choice &&
                e.target === selectedButton.current &&
                reviewButton.current
              ) {
                e.preventDefault();
                reviewButton.current.focus();
              }
            }}
          >
            <div className="booking-line">
              <h2 id="book-title" className="cf-heading">
                {moving
                  ? 'Choose a new time'
                  : hasVisits
                    ? 'Book another visit'
                    : 'Choose a time'}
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
            {showOpenings && !moving && !data.visits.length && (
              <p>No scheduled appointments.</p>
            )}
            {!moving && data.services && selected && (
              <BookingOptions
                services={data.services}
                selected={selected}
                disabled={saving || loading}
                select={chooseOption}
              />
            )}
            {!moving && service && selected?.mode === 'in_person' && (
              <PracticePicker
                key={patient.id + service.id}
                clinic={patient.clinic}
                service={service}
                selected={selected}
                doctorId={filter.doctorId}
                doctorName={data.directory.get(filter.doctorId)?.name}
                disabled={saving || loading}
                select={chooseOption}
                recheck={recheck}
              />
            )}
            {!loading &&
              !moving &&
              filter.optionId &&
              selected &&
              filter.optionId !== selected.id && (
                <Alert tone="warning">
                  Your previous visit type is unavailable. Review the current options.
                </Alert>
              )}
            {switchingOption && (
              <span className="sr-only" role="status">
                Loading appointments
              </span>
            )}
            {showOpenings && earliest && !filter.offset && (
              <div className="first-opening" inert={switchingOption}>
                <div className="visit-doctor">
                  <Portrait doctor={data.directory.get(earliest.doctorId)} />
                  <div>
                    <strong>Next available · {name(earliest)}</strong>
                    <When item={earliest} />
                  </div>
                </div>
                <Button
                  variant="secondary"
                  disabled={saving}
                  onClick={(e) => select(earliest, e.currentTarget)}
                >
                  {choice?.id === earliest.id ? 'Selected' : 'Select earliest'}
                </Button>
              </div>
            )}
            {!moving && (
              <details
                className="clinician-picker"
                open={expanded ?? hasVisits}
                onToggle={(e) => setExpanded(e.currentTarget.open)}
              >
                <summary>
                  <span id="clinician-title">Choose a clinician</span>
                  <strong>
                    {data.directory.get(filter.doctorId)?.name ?? 'Any available clinician'}
                  </strong>
                  <ChevronDown size={18} aria-hidden />
                </summary>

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
                  {[...data.directory.values()].map((doctor) => {
                    const opening =
                      showOpenings &&
                      !filter.offset &&
                      data.slots.find(
                        (slot) =>
                          slot.doctorId === doctor.id &&
                          !occupied.has(Date.parse(slot.startsAt)),
                      );
                    return (
                      <Choice key={doctor.id} value={doctor.id}>
                        <Clinician doctor={doctor} />
                        <span className="doctor-opening">
                          {opening ? (
                            <When item={opening} />
                          ) : filter.doctorId === doctor.id ? (
                            'Selected'
                          ) : (
                            'View times'
                          )}
                        </span>
                      </Choice>
                    );
                  })}
                </ChoiceGroup>
              </details>
            )}
            {!showOpenings ? (
              <Skeleton label="Loading appointments" />
            ) : (
              <div className="opening-results" inert={switchingOption}>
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
                            : 'Try another visit type or check back later.'}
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
                              pressed={choice?.id === slot.id}
                              disabled={saving || taken}
                              onClick={(e) =>
                                select(
                                  choice?.id === slot.id ? undefined : slot,
                                  e.currentTarget,
                                )
                              }
                            >
                              <strong>
                                {time.format(start)}
                                {taken ? ' · Busy' : ''}
                              </strong>
                              <span>{name(slot)}</span>
                              <span className="sr-only">
                                {' '}
                                on {label}
                                {taken ? ', already booked' : ''}
                              </span>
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
                  <div className="booking-line booking-review" data-selected={!!choice}>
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
                      open={reviewing && !!choice}
                      onOpenChange={setReviewing}
                      trigger={
                        <Button ref={reviewButton} disabled={!choice || saving}>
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
                          void submit(
                            moving
                              ? { move: moving, to: choice }
                              : { book: choice, option: selected },
                          );
                      }}
                    >
                      {choice && (
                        <div className="visit-details">
                          <strong>{name(choice)}</strong>
                          {moving ? (
                            <VisitTerms terms={moving.terms} />
                          ) : (
                            selected &&
                            service && (
                              <div className="visit-terms">
                                <strong>{service.name}</strong> · {titles[selected.mode]}
                                {selected.mode === 'in_person' && (
                                  <p>
                                    {selected.location.name} · {selected.location.address}
                                  </p>
                                )}
                                <p>{fee(service.feeCents)} · Pay after your visit</p>
                              </div>
                            )
                          )}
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
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
