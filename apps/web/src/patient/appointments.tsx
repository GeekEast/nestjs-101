import { JoinList } from './waitlist';
import { useFollowUps, outside, range } from '../portal-core/follow-ups';
import { PatientPlans } from './follow-ups';
import { ServiceChoices } from './service-choices';
import { Link, useLocation, useNavigate } from 'react-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Dialog, Skeleton } from '@careflow/ui';
import {
  ArrowRight,
  Bell,
  CalendarClock,
  CircleCheck,
  Clock3,
  RefreshCw,
  UserRound,
  CalendarDays,
  MapPin,
  Video,
  Phone,
} from 'lucide-react';
import { clinics, type Session } from '../portal-core/identity';
import { BookingOptions, VisitTerms, titles, fee } from '../booking';
import { PatientPreparation } from '../visits/intake';
import { roomUrl } from '../room/room';
import { HistoryLink, useRecentVisits } from '../visits/history';
import { PatientHeading } from '../portal-core/patient-heading';
import {
  Clinicians,
  Clinician,
  SlotCalendar,
  When,
  dayOf,
  dateLabel,
  availableAt,
  zoneName,
  day,
  time,
} from './availability';
import { createApiClient } from '@careflow/api-client';
import {
  changeAppointment,
  pageSize,
  schedule,
  SessionChanged,
  type Change,
  type Slot,
  type Visit,
} from './schedule';
import { PracticePicker } from './practice-picker';
import './appointments.css';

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

function Reminder({ enabled, startsAt }: { enabled?: boolean; startsAt: string }) {
  if (enabled === undefined) return null;
  const minutes = (Date.parse(startsAt) - Date.now()) / 60000;
  if (minutes <= 0) return null;
  return (
    <p className="visit-reminder">
      <Bell size={16} aria-hidden />
      {!enabled
        ? 'Appointment reminders are off.'
        : minutes > 1440
          ? 'Reminders 24 hours and 15 minutes before your visit.'
          : minutes > 15
            ? 'Reminder 15 minutes before your visit.'
            : 'Too soon for another reminder.'}
    </p>
  );
}

type Panel = 'book' | 'visits';
export function Appointments({
  patient,
  panel,
  setPanel,
  reminders,
  onUpdate,
  checking,
  recheck,
}: {
  patient: Session;
  panel?: Panel;
  setPanel: (panel: Panel) => void;
  reminders?: boolean;
  onUpdate: () => Promise<void>;
  checking: boolean;
  recheck: () => void;
}) {
  const navigate = useNavigate();
  const route = useLocation();
  const [filter, setFilter] = useState<Filter>(() => {
    const id = new URLSearchParams(route.search).get('doctorId') ?? '';
    return {
      optionId: new URLSearchParams(route.search).get('optionId') ?? undefined,
      doctorId: /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? id : '',
      offset: 0,
    };
  });
  const { moving } = filter;
  const [snapshot, setSnapshot] = useState<{
    owner: Session;
    filter: Filter;
    data: Schedule;
  }>();
  const data = snapshot?.owner === patient ? snapshot.data : undefined;
  const [reviewing, setReviewing] = useState(false);
  const [byDoctor, setByDoctor] = useState(!!filter.doctorId);
  const [pickedDay, setPickedDay] = useState<number>();
  const showVisits = panel === 'visits' && !moving;
  const plans = useFollowUps(patient, checking || (!showVisits && !moving), recheck);
  const linked = moving ? plans.rows.find((p) => p.booking === moving.id) : undefined;
  const browsing = byDoctor && !filter.doctorId && !moving;
  const { rows: recent, error: historyFailed } = useRecentVisits({
    member: patient,
    checking: checking || !(showVisits || browsing),
    recheck,
  });
  function switchPanel(next: Panel) {
    const url = new URL(location.href);
    url.searchParams.delete('doctorId');
    url.searchParams.delete('optionId');
    url.searchParams.set('view', next);
    url.hash = '';
    void navigate(url.pathname + url.search, {
      replace: true,
      state: { bookingKey: route.state?.bookingKey ?? route.key },
    });
    setPanel(next);
  }

  const [uncertain, setUncertain] = useState<Change>();
  const [retry, setRetry] = useState(0);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const firstOpening = useRef<HTMLButtonElement>(null);
  const selectedButton = useRef<HTMLButtonElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [choice, choose] = useState<Slot>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Message>();
  const busy = useRef(false);
  const active = useRef(false);
  const status = useRef<HTMLDivElement>(null);
  const receipt =
    notice?.visit && data && !loading && !failed && !uncertain && !checking
      ? notice.visit
      : undefined;
  useEffect(() => {
    if (receipt) status.current?.focus();
  }, [receipt]);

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
        if (!panel) setPanel(result.visits.length ? 'visits' : 'book');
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
          if (resultNotice.tone === 'success') {
            setUncertain(undefined);
            switchPanel('visits');
            void onUpdate();
          }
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
          switchPanel('visits');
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
        setSnapshot({ owner: patient, filter, data: result });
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
        if (
          dock &&
          getComputedStyle(dock).position === 'fixed' &&
          button.getBoundingClientRect().bottom > dock.getBoundingClientRect().top
        )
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

  function go(day: number) {
    choose(undefined);
    setReviewing(false);
    setNotice(undefined);
    setPickedDay(day);
  }
  function group(by: boolean) {
    if (by === byDoctor && !filter.doctorId) return;
    setByDoctor(by);
    choose(undefined);
    setReviewing(false);
    setNotice(undefined);
    setPickedDay(undefined);
    if (filter.doctorId) refresh('');
  }
  function load(next: Filter) {
    setPickedDay(undefined);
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
    switchPanel(visit ? 'book' : 'visits');
    setByDoctor(!!visit);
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
        void navigate(roomUrl());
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
      else {
        if (booking) switchPanel('visits');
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
      }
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
    if (!booking) {
      switchPanel('visits');
      void plans.refresh();
    }
    void onUpdate();
    // The server may have committed even when the response was lost. Never replay a write.
    load({ optionId: filter.optionId, doctorId: filter.doctorId, offset: 0 });
    status.current?.focus();
    status.current?.scrollIntoView({ block: 'start' });
  }

  // A direct visit without an explicit tab is resolved by the schedule read.
  // Do not show the booking screen while an upcoming visit is still possible.
  if (!panel && !failed)
    return (
      <main className="patient-schedule" aria-label="Appointments">
        <Skeleton variant="section" label="Loading appointments" />
      </main>
    );

  const name = (item: Slot | Visit) => data?.directory.get(item.doctorId)?.name;
  const occupied = new Set(data?.visits.map((v) => Date.parse(v.startsAt)));
  const available =
    data?.slots.filter(
      (slot) =>
        !occupied.has(Date.parse(slot.startsAt)) && Date.parse(slot.startsAt) > Date.now(),
    ) ?? [];
  const start = available[0] ?? data?.slots[0];
  const date =
    pickedDay ?? (choice ? dayOf(choice.startsAt) : start ? dayOf(start.startsAt) : undefined);
  const earliest = available.find((slot) => dayOf(slot.startsAt) === date);
  const root = '/patient?clinic=' + patient.clinic;
  // Only show the receipt after the scheduled list confirms the committed version.
  if (receipt) {
    return (
      <main className="patient-schedule">
        <div className="visit-receipt" ref={status} tabIndex={-1}>
          <CircleCheck aria-hidden size={40} />
          <h1 className="cf-title">{notice?.text}</h1>
          <p>
            {patient.name} · {clinics[patient.clinic]}
          </p>
          <div className="receipt-details">
            <strong>{name(receipt)}</strong>
            <When item={receipt} />
            <VisitTerms terms={receipt.terms} />
            <Reminder enabled={reminders} startsAt={receipt.startsAt} />
          </div>
          <Button onClick={() => setNotice(undefined)}>
            View my visits <ArrowRight size={18} aria-hidden />
          </Button>
          {patient.notifications && (
            <Link to={root + '&view=notifications'} className="room-link">
              <Bell size={17} aria-hidden /> View notifications
            </Link>
          )}
        </div>
      </main>
    );
  }
  const selected = data?.selected;
  const service = data?.services?.find((s) => s.options.some((o) => o.id === selected?.id));
  const switchingOption =
    loading && !moving && !!selected && !!filter.optionId && filter.optionId !== selected.id;
  const showOpenings = !loading || switchingOption || snapshot?.filter === filter;
  const next = data?.visits.find((visit) => Date.parse(visit.startsAt) > Date.now());
  const practitioner = data?.directory.get(choice?.doctorId ?? filter.doctorId);
  const mode = moving?.terms?.mode ?? selected?.mode;
  const Icon = mode === 'phone' ? Phone : mode === 'in_person' ? MapPin : Video;
  const cents = moving?.terms?.cents ?? service?.feeCents;
  const site =
    moving?.terms?.location ?? (selected?.mode === 'in_person' ? selected.location : undefined);
  const title = moving?.terms?.serviceName ?? service?.name;
  const quick = !choice && !browsing && !!earliest;
  return (
    <main className="patient-schedule" data-booking={!showVisits}>
      <PatientHeading
        title={
          !panel
            ? 'Appointments'
            : showVisits
              ? 'My visits'
              : moving
                ? 'Reschedule visit'
                : 'Book a visit'
        }
      >
        {showVisits ? (
          <p>{clinics[patient.clinic]} · Sydney time</p>
        ) : (
          data && (
            <p>
              {title && title + ' · '}30 min{cents !== undefined ? ' · ' + fee(cents) : ''}
            </p>
          )
        )}
      </PatientHeading>
      <div ref={status} tabIndex={-1} className="booking-status">
        {saving ? (
          <Alert>Updating your appointments…</Alert>
        ) : (uncertain || notice?.visit) && loading && !failed ? (
          <Alert>Checking the latest appointment details…</Alert>
        ) : (
          notice &&
          !notice.visit && (
            <Alert tone={notice.tone}>
              <div>
                <span>{notice.text}</span>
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
        <Skeleton
          variant="rows"
          label={showVisits ? 'Loading appointments' : 'Loading available times'}
        />
      ) : (
        <>
          {showVisits ? (
            <div className="patient-columns">
              <PatientPlans
                plans={plans}
                updated={() => {
                  retryRead();
                  void onUpdate();
                }}
              />
              <section
                id="my-visits"
                tabIndex={-1}
                className="scheduled-card"
                aria-labelledby="visits-title"
              >
                <div className="booking-line room-heading">
                  <h2 id="visits-title" className="cf-heading">
                    {next ? 'Next appointment' : 'My appointments'}
                  </h2>
                  <Link className="room-link" to={roomUrl()}>
                    Waiting room <ArrowRight size={16} aria-hidden />
                  </Link>
                </div>
                {!data.visits.length && <p>No scheduled appointments.</p>}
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
                      <Reminder enabled={reminders} startsAt={visit.startsAt} />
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
                          description={
                            plans.rows.some((p) => p.booking === visit.id)
                              ? 'This time will be released. Your follow-up will be ready to book again.'
                              : 'This will release the time for another patient.'
                          }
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

                <div className="booking-line past-title">
                  <h2 className="cf-heading">Past visits</h2>
                  <HistoryLink />
                </div>
                {historyFailed ? (
                  <p>Visit history unavailable. Open visit history to try again.</p>
                ) : recent?.length === 0 ? (
                  <p>No completed visits yet.</p>
                ) : (
                  recent?.slice(0, 3).map((r) => (
                    <div className="booking-line recent" key={r.id}>
                      <div>
                        <strong>{r.name}</strong>
                        <div>
                          {new Intl.DateTimeFormat('en-AU', {
                            dateStyle: 'medium',
                            timeZone: 'Australia/Sydney',
                          }).format(new Date(r.startsAt))}
                          {r.terms ? ' · ' + titles[r.terms.mode] : ''}
                        </div>
                      </div>
                      <Link
                        className="room-link"
                        to={
                          root +
                          '&view=book&doctorId=' +
                          encodeURIComponent(r.doctorId) +
                          (r.terms ? '&optionId=' + encodeURIComponent(r.terms.optionId) : '')
                        }
                      >
                        Book again<span className="sr-only"> with {r.name}</span>
                      </Link>
                    </div>
                  ))
                )}
              </section>
              <aside className="patient-summary visit-tools">
                <h2 className="cf-heading">
                  {patient.notifications ? 'Visit reminders' : 'Plan a visit'}
                </h2>
                {patient.notifications && (
                  <>
                    <p>
                      {reminders === undefined
                        ? 'Check your notification preferences.'
                        : reminders
                          ? 'Reminders are on for 24 hours and 15 minutes before a visit.'
                          : 'Reminders are off. Booking changes still appear in Notifications.'}
                    </p>
                    <Link to={root + '&view=notifications'} className="room-link">
                      <Bell aria-hidden size={17} /> Notifications and settings
                    </Link>
                  </>
                )}
                <Link className="book-more" to={root + '&view=book'}>
                  Book another visit <ArrowRight size={18} aria-hidden />
                </Link>
              </aside>
            </div>
          ) : (
            <section
              id="book-title"
              className="patient-columns opening-card"
              aria-label={moving ? 'Choose a new time' : 'Choose a time'}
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
              <div className="calendar-column">
                {!moving && patient.workplaces && (
                  <Dialog
                    title="Services and locations"
                    description="Choose a service across all clinics. Your current appointment won’t change."
                    trigger={
                      <Button variant="ghost" disabled={saving || loading || checking}>
                        All services and locations
                      </Button>
                    }
                  >
                    <ServiceChoices
                      from={patient.id}
                      workplaces={patient.workplaces}
                      recheck={recheck}
                    />
                  </Dialog>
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

                <div className="booking-line schedule-options">
                  {!moving ? (
                    <div className="search-mode" role="group" aria-label="Find a visit">
                      <button
                        type="button"
                        aria-pressed={!byDoctor}
                        disabled={loading || saving}
                        onClick={() => group(false)}
                      >
                        <Clock3 size={16} aria-hidden />
                        By time
                      </button>
                      <button
                        type="button"
                        aria-pressed={byDoctor}
                        disabled={loading || saving}
                        onClick={() => {
                          if (!byDoctor) group(true);
                        }}
                      >
                        <UserRound size={16} aria-hidden />
                        By clinician
                      </button>
                    </div>
                  ) : (
                    <strong>Choose a new time</strong>
                  )}
                  <div className="zone">
                    Sydney time
                    {start
                      ? ' · ' + zoneName(Date.parse((choice ?? earliest ?? start).startsAt))
                      : ''}
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Refresh"
                      aria-busy={loading}
                      disabled={loading || saving}
                      onClick={() => {
                        setNotice(undefined);
                        retryRead();
                      }}
                    >
                      <RefreshCw size={15} aria-hidden />
                    </Button>
                  </div>
                </div>
                {switchingOption && (
                  <span className="sr-only" role="status">
                    Loading appointments
                  </span>
                )}
                {browsing ? (
                  <Clinicians
                    doctors={data.directory}
                    recent={new Set(recent?.map((r) => r.doctorId))}
                    openings={filter.offset ? [] : available}
                    choose={(id) => {
                      setNotice(undefined);
                      refresh(id);
                    }}
                    disabled={saving || loading}
                  />
                ) : (
                  <>
                    {byDoctor && !moving && (
                      <div className="booking-line chosen-clinician">
                        <div className="visit-doctor">
                          {practitioner ? (
                            <Clinician doctor={practitioner} />
                          ) : (
                            <span>Selected clinician</span>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          onClick={() => group(true)}
                          disabled={loading || saving}
                        >
                          Change clinician
                        </Button>
                      </div>
                    )}
                    {!moving &&
                      selected &&
                      service &&
                      patient.waitlist &&
                      (!filter.doctorId || data.directory.has(filter.doctorId)) && (
                        <JoinList
                          key={selected.id + filter.doctorId}
                          member={patient}
                          checking={checking || loading || saving}
                          recheck={recheck}
                          service={service}
                          option={selected}
                          doctor={
                            filter.doctorId ? data.directory.get(filter.doctorId) : undefined
                          }
                        />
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

                        {date !== undefined && data.slots.length > 0 && (
                          <SlotCalendar
                            firstOpening={firstOpening}
                            date={date}
                            slots={data.slots}
                            available={available}
                            occupied={occupied}
                            doctors={data.directory}
                            choice={choice}
                            disabled={saving || loading}
                            select={select}
                            go={go}
                            paged={!!filter.offset || data.more}
                          />
                        )}
                        {(filter.offset > 0 || data.more) && (
                          <div className="booking-line">
                            <Button
                              variant="ghost"
                              disabled={saving || loading || !filter.offset}
                              onClick={() => refresh(filter.doctorId, filter.offset - pageSize)}
                            >
                              Earlier times
                            </Button>
                            <Button
                              variant="ghost"
                              disabled={
                                saving ||
                                loading ||
                                !data.more ||
                                filter.offset + pageSize > 10000
                              }
                              onClick={() => refresh(filter.doctorId, filter.offset + pageSize)}
                            >
                              Later times
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
              <aside
                className="patient-summary booking-review"
                aria-label="Visit summary"
                inert={switchingOption}
              >
                <div className="summary-details" aria-live="polite">
                  <h2 className="cf-heading">{moving ? 'New time' : 'Your visit'}</h2>
                  <div className="summary-line">
                    <Icon size={19} aria-hidden />
                    <div>
                      <strong>{mode ? titles[mode] + ' consultation' : 'Appointment'}</strong>
                      <div>{title && title + ' · '}30 min</div>
                    </div>
                  </div>
                  {site && (
                    <div className="summary-line">
                      <MapPin size={19} aria-hidden />
                      <div>
                        <strong>{site.name}</strong>
                        <div>{site.address}</div>
                      </div>
                    </div>
                  )}
                  {!browsing && date !== undefined && (
                    <div className="summary-line">
                      <CalendarDays size={19} aria-hidden />
                      <div>
                        <strong>{dateLabel(date)}</strong>
                        <div>
                          {choice
                            ? availableAt(choice) + ' ' + zoneName(Date.parse(choice.startsAt))
                            : 'Choose a time'}
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="summary-line">
                    <UserRound size={19} aria-hidden />
                    <div>
                      <strong>
                        {practitioner?.name ??
                          (browsing ? 'Choose a clinician' : 'Any clinician')}
                      </strong>
                      <div>
                        {practitioner?.specialty ??
                          (browsing
                            ? 'View their next available times'
                            : 'Select a time or browse by clinician')}
                      </div>
                    </div>
                  </div>
                  {cents !== undefined && (
                    <div className="booking-line fee">
                      <div>
                        <strong>Visit fee</strong>Pay after your visit
                      </div>
                      <strong>{fee(cents)}</strong>
                    </div>
                  )}
                </div>
                <div className="compact-review" aria-live="polite">
                  {choice ? (
                    <>
                      <strong>{name(choice)}</strong>
                      <When item={choice} />
                    </>
                  ) : quick ? (
                    <>
                      <strong>Earliest · {availableAt(earliest)}</strong>
                      <span>
                        {name(earliest)} · {dateLabel(dayOf(earliest.startsAt))}
                      </span>
                    </>
                  ) : (
                    <strong>{browsing ? 'Choose a clinician' : 'Choose a time'}</strong>
                  )}
                  {cents !== undefined && <span> · {fee(cents)}</span>}
                </div>
                {quick ? (
                  <Button
                    className="first-opening"
                    disabled={saving || loading}
                    onClick={() => {
                      const slot = firstOpening.current;
                      if (slot) {
                        select(earliest, slot);
                        slot.focus({ preventScroll: true });
                      }
                    }}
                  >
                    Select earliest<span> · {availableAt(earliest)}</span>
                  </Button>
                ) : (
                  <Dialog
                    open={!checking && reviewing && !!choice}
                    onOpenChange={setReviewing}
                    trigger={
                      <Button ref={reviewButton} disabled={!choice || saving || loading}>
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
                        {linked && outside(linked, choice.startsAt) && (
                          <Alert tone="warning">
                            Outside the recommended dates of {range(linked)}. You can still move
                            this follow-up.
                          </Alert>
                        )}
                        <Reminder enabled={reminders} startsAt={choice.startsAt} />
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
                )}
              </aside>
            </section>
          )}
        </>
      )}
    </main>
  );
}
