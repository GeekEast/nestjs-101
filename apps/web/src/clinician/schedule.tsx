import { useNavigate, useSearchParams } from 'react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { catalogue, titles, ServicePicker, type Service } from '../booking';
import {
  Alert,
  Toggle,
  Badge,
  Button,
  Card,
  Dialog,
  SelectField,
  Skeleton,
} from '@careflow/ui';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { clinics, type Session } from '../portal-core/identity';
import { SessionChanged } from '../booking';
import { week, change, type Edit, type Entry } from './availability';
import {
  boundaries,
  dateLabel,
  localDate,
  monday,
  shift,
  timeLabel,
  weekAxis,
} from './calendar';
import './schedule.css';

type Notice = { tone: 'success' | 'warning' | 'danger'; text: string };
type Draft = {
  serviceId?: string;
  optionIds?: string[];
  date: string;
  start?: string;
  end?: string;
};
function AddAvailability({
  draft,
  refreshing,
  services,
  update,
  days,
  entries,
  submit,
  close,
}: {
  draft: Draft;
  refreshing: boolean;
  services?: Service[];
  update: (value: Draft) => void;
  days: string[];
  entries: Entry[];
  submit: (edit: Edit) => void;
  close: () => void;
}) {
  const now = Date.now();
  const today = localDate(now);
  const { date, start, end } = draft;
  const service = services?.find((s) => s.id === draft.serviceId) ?? services?.[0];
  const optionIds = service?.options
    .filter((o) => (draft.optionIds ? draft.optionIds.includes(o.id) : o.mode !== 'in_person'))
    .map((o) => o.id);

  const expired = date < today || (start && Date.parse(start) <= now);
  const options = boundaries(date).filter((v) => Date.parse(v) > now);

  const starts = options.slice(0, -1);
  const startsAt =
    starts.find((s) => s === start) ??
    starts.find((s) => timeLabel(s).startsWith('9:00 am')) ??
    starts[0];
  const ends = options.slice(options.indexOf(startsAt) + 1);
  const endsAt = ends.find((s) => s === end) ?? ends[Math.min(5, ends.length - 1)];
  const count = ends.indexOf(endsAt) + 1;
  const overlaps = entries.some(
    (row) =>
      Date.parse(row.startsAt) >= Date.parse(startsAt) &&
      Date.parse(row.startsAt) < Date.parse(endsAt),
  );
  return (
    <Card className="add-hours" aria-label="Add availability">
      <div className="schedule-tools">
        <h2 className="cf-heading">Add availability</h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close availability form"
          onClick={close}
        >
          <X size={18} />
        </Button>
      </div>
      {services && service && optionIds && (
        <div className="booking-options">
          <ServicePicker
            services={services}
            service={service}
            select={(s) => update({ ...draft, serviceId: s.id, optionIds: undefined })}
          />
          <div className="publish-options" role="group" aria-label="Offered consultation types">
            {service.options.map((o) => {
              const pressed = optionIds.includes(o.id);
              return (
                <Toggle
                  key={o.id}
                  pressed={pressed}
                  onClick={() => {
                    const keep = service.options
                      .filter(
                        (other) =>
                          optionIds.includes(other.id) &&
                          other.id !== o.id &&
                          !(o.mode === 'in_person' && other.mode === 'in_person'),
                      )
                      .map((other) => other.id);
                    update({ ...draft, optionIds: pressed ? keep : [...keep, o.id] });
                  }}
                >
                  {o.mode === 'in_person' ? o.location.name : titles[o.mode]}
                </Toggle>
              );
            })}
          </div>
          <p>
            Offer remote visits and up to one practice location. Each time can be booked once.
          </p>
          {!optionIds.length && <Alert tone="warning">Select at least one visit type.</Alert>}
        </div>
      )}
      {services && !service && <Alert tone="warning">No active services available.</Alert>}
      <div className="range-fields">
        <SelectField
          label="Date"
          autoFocus
          value={date}
          onChange={(e) => {
            update({ ...draft, date: e.target.value, start: undefined, end: undefined });
          }}
        >
          {date < today && (
            <option value={date} disabled>
              {dateLabel(date)} (past)
            </option>
          )}
          {days
            .filter((d) => d >= today)
            .map((d) => (
              <option value={d} key={d}>
                {dateLabel(d)}
              </option>
            ))}
        </SelectField>
        {starts.length > 0 && (
          <>
            <SelectField
              label="Start time"
              value={startsAt}
              onChange={(e) => {
                update({ ...draft, start: e.target.value, end: undefined });
              }}
            >
              {starts.map((s) => (
                <option value={s} key={s}>
                  {timeLabel(s)}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="End time"
              value={endsAt}
              onChange={(e) => update({ ...draft, start: startsAt, end: e.target.value })}
            >
              {ends.map((s) => (
                <option value={s} key={s}>
                  {timeLabel(s)}
                  {localDate(Date.parse(s)) !== date ? ' next day' : ''}
                </option>
              ))}
            </SelectField>
            <Button
              disabled={
                refreshing || !!expired || overlaps || (!!services && !optionIds?.length)
              }
              onClick={() => submit({ startsAt, endsAt, optionIds })}
            >
              Publish {count} {count === 1 ? 'slot' : 'slots'}
            </Button>
          </>
        )}
      </div>
      {expired ? (
        <Alert tone="warning">This range has passed. Select a new date or start time.</Alert>
      ) : !starts.length ? (
        <Alert>No future times remain on this date.</Alert>
      ) : overlaps ? (
        <Alert tone="warning">This range overlaps your schedule. Choose another time.</Alert>
      ) : (
        <p>Patients can book these 30-minute slots as soon as you publish.</p>
      )}
    </Card>
  );
}

function Month({
  from,
  today,
  disabled,
  load,
}: {
  from: string;
  today: string;
  disabled: boolean;
  load: (date: string) => void;
}) {
  const anchor = shift(from, 6);
  const month = anchor.slice(0, 7);
  const start = monday(month + '-01');
  const weeks = Array.from({ length: 6 }, (_, i) => shift(start, i * 7)).filter(
    (date) => date.slice(0, 7) <= month,
  );
  return (
    <div className="month-picker" role="group" aria-label="Choose a week">
      <strong>
        {new Intl.DateTimeFormat('en-AU', {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(Date.parse(anchor))}
      </strong>
      <div aria-hidden="true">
        {[...'MTWTFSS'].map((day, i) => (
          <span key={i}>{day}</span>
        ))}
      </div>
      {weeks.map((weekStart) => (
        <button
          key={weekStart}
          type="button"
          aria-current={weekStart === from ? 'true' : undefined}
          disabled={disabled}
          onClick={() => load(weekStart)}
        >
          <span className="sr-only">
            Week of {dateLabel(weekStart)} {weekStart.slice(0, 4)} ·
          </span>
          {Array.from({ length: 7 }, (_, i) => {
            const date = shift(weekStart, i);
            return (
              <span
                key={date}
                data-today={date === today}
                data-outside={date.slice(0, 7) !== month}
              >
                {Number(date.slice(-2))}
              </span>
            );
          })}
        </button>
      ))}
    </div>
  );
}

export function ClinicianSchedule({
  practitioner,
  checking,
  recheck,
}: {
  practitioner: Session;
  checking: boolean;
  recheck: () => void;
}) {
  const now = Date.now();
  const today = localDate(now);
  const current = monday(today);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const value = params.get('week');
  const from =
    value &&
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    monday(value) === value
      ? value
      : current;
  const [revision, refresh] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    owner: Session;
    revision: number;
    from: string;
    rows: Entry[];
    services?: Service[];
  }>();
  const entries =
    snapshot?.owner === practitioner && snapshot.from === from ? snapshot.rows : undefined;
  const refreshing = !!entries && snapshot?.revision !== revision;
  const axis = useMemo(
    () => weekAxis(from, entries?.map((e) => e.startsAt) ?? []),
    [from, entries],
  );
  const add = useRef<HTMLButtonElement>(null);
  const [showEmpty, setShowEmpty] = useState(false);
  const [selectedDay, selectDay] = useState<string>();
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const busy = useRef(false);
  const active = useRef(false);
  const days = Array.from({ length: 7 }, (_, i) => shift(from, i));
  const booked = entries?.filter((e) => e.patientName !== null).length ?? 0;
  const open =
    entries?.filter((e) => e.patientName === null && !e.held && Date.parse(e.startsAt) > now)
      .length ?? 0;
  const held = entries?.filter((e) => e.held).length ?? 0;
  const clinic = practitioner.clinic;

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  useEffect(() => {
    if (checking) return;
    const ctrl = new AbortController();
    Promise.all([
      week(clinic, from, ctrl.signal),
      catalogue(
        'clinician',
        clinic,
        AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
      ),
    ])
      .then(([rows, services]) => {
        if (!ctrl.signal.aborted) {
          setSnapshot({
            owner: practitioner,
            revision,
            from,
            services,
            rows: rows.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)),
          });
          setFailed(false);
        }
      })
      .catch((error) => {
        if (ctrl.signal.aborted) return;
        if (error instanceof SessionChanged) recheck();
        else {
          setSnapshot(undefined);
          setFailed(true);
        }
      });
    return () => {
      ctrl.abort();
    };
  }, [clinic, practitioner, checking, from, revision, recheck]);

  function load(date: string, message?: Notice) {
    if (date !== from) selectDay(undefined);
    if (date !== from || message?.tone === 'success') setDraft(undefined);
    // Never carry the week across a date change or a write with an uncertain result.
    if (date !== from || message) setSnapshot(undefined);
    setFailed(false);
    setNotice(message);
    const url = new URL(location.href);
    if (date === current) url.searchParams.delete('week');
    else url.searchParams.set('week', date);
    void navigate(url.pathname + url.search, { replace: true });
    refresh((n) => n + 1);
  }
  async function save(edit: Edit) {
    if (busy.current || refreshing) return;
    busy.current = true;
    setSaving(true);
    const withdrawing = 'id' in edit;
    let message: Notice;
    try {
      const result = await change(clinic, edit);
      if (result === 'saved')
        message = {
          tone: 'success',
          text: withdrawing ? 'Time withdrawn.' : 'Availability published.',
        };
      else if (result === 'invalid')
        message = { tone: 'warning', text: 'Choose future times on the same Sydney day.' };
      else
        message = {
          tone: 'warning',
          text: withdrawing
            ? 'That time is no longer open. Check your schedule.'
            : 'The schedule changed. No slots were published.',
        };
    } catch (error) {
      if (error instanceof SessionChanged) {
        if (active.current) recheck();
        return;
      }
      message = {
        tone: 'warning',
        text: 'Could not confirm the change. Check your schedule before trying again.',
      };
    } finally {
      busy.current = false;
      if (active.current) setSaving(false);
    }
    if (active.current) load(from, message);
  }
  const next = entries?.find(
    (row) => row.patientName !== null && Date.parse(row.startsAt) >= now,
  );
  const todayRows =
    entries?.filter((row) => localDate(Date.parse(row.startsAt)) === today) ?? [];
  const todayBooked = todayRows.filter((row) => row.patientName !== null).length;
  const todayHeld = todayRows.filter((row) => row.held).length;
  const todayOpen = todayRows.filter(
    (row) => row.patientName === null && !row.held && Date.parse(row.startsAt) > now,
  ).length;
  return (
    <main className="clinician-schedule" aria-busy={refreshing || (!entries && !failed)}>
      <aside className="schedule-rail">
        <Month from={from} today={today} load={load} disabled={saving} />
        {!saving && !failed && from === current && (
          <div className="today-count">
            <strong>Today · {dateLabel(today)}</strong>
            {entries && (
              <p>
                {todayBooked} booked · {todayOpen} available
                {todayHeld > 0 && ' · ' + todayHeld + ' on hold'}
              </p>
            )}
          </div>
        )}
      </aside>
      <div className="schedule-tools schedule-heading">
        <div>
          <h1 className="cf-title">My schedule</h1>
          <p>
            <Clock3 size={16} aria-hidden /> Sydney time · 30-minute visits
          </p>
        </div>
        <Button
          ref={add}
          disabled={!entries || refreshing || saving || !!draft || from < current}
          onClick={() =>
            setDraft({
              date:
                selectedDay && selectedDay >= today
                  ? selectedDay
                  : (days.find((d) => d > today) ?? today),
            })
          }
        >
          <Plus aria-hidden size={18} />
          Add availability
        </Button>
      </div>
      <div className="schedule-tools week-controls">
        <div className="week-heading">
          <Button
            size="icon"
            variant="secondary"
            disabled={saving}
            aria-label="Previous week"
            onClick={() => load(shift(from, -7))}
          >
            <ChevronLeft size={18} />
          </Button>
          <Button
            size="icon"
            variant="secondary"
            disabled={saving}
            aria-label="Next week"
            onClick={() => load(shift(from, 7))}
          >
            <ChevronRight size={18} />
          </Button>
          <h2 className="cf-heading" aria-live="polite">
            {dateLabel(from)} – {dateLabel(days[6])} {days[6].slice(0, 4)}
          </h2>
        </div>
        <div>
          <Button
            variant="ghost"
            disabled={saving}
            onClick={() => {
              selectDay(undefined);
              load(current);
            }}
          >
            <CalendarDays size={16} aria-hidden />
            Today
          </Button>
          <Button
            variant="secondary"
            disabled={saving || refreshing}
            onClick={() => load(from)}
          >
            <RefreshCw size={16} aria-hidden />
            Refresh
          </Button>
        </div>
      </div>
      {!saving &&
        !failed &&
        (next ? (
          <section aria-label="Next patient" className="next-patient">
            <a href="#next-booking" onClick={() => selectDay(undefined)}>
              Next patient · {next.patientName}
              <time dateTime={next.startsAt}>
                {dateLabel(localDate(Date.parse(next.startsAt)))} · {timeLabel(next.startsAt)}
              </time>
            </a>
          </section>
        ) : (
          <p className="week-summary" role="status">
            {!entries ? (
              <span className="schedule-pending">Loading schedule</span>
            ) : entries.length === 0 ? (
              'No times published this week.'
            ) : (
              'No upcoming patients this week.'
            )}
          </p>
        ))}
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {failed ? (
        <Card className="schedule-error">
          <Alert tone="danger">We could not load your schedule.</Alert>
          <Button onClick={() => load(from, notice)}>Try again</Button>
        </Card>
      ) : saving ? (
        <Skeleton label="Saving changes" />
      ) : (
        <>
          {draft && entries && (
            <AddAvailability
              draft={draft}
              refreshing={refreshing}
              services={snapshot?.services}
              update={setDraft}
              entries={entries}
              days={days}
              submit={(edit) => {
                if (selectedDay) selectDay(draft.date);
                void save(edit);
              }}
              close={() => {
                setDraft(undefined);
                requestAnimationFrame(() => add.current?.focus());
              }}
            />
          )}
          <section className="week-board" aria-label="Weekly schedule">
            <div className="day-strip" role="group" aria-label="Focus on a day">
              {days.map((date, i) => (
                <button
                  key={date}
                  type="button"
                  disabled={!entries}
                  aria-pressed={selectedDay === date}
                  aria-controls="week-days"
                  onClick={() => {
                    setShowEmpty(false);
                    selectDay(selectedDay === date ? undefined : date);
                  }}
                >
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]}{' '}
                  <strong>{Number(date.slice(-2))}</strong>
                  <span className="sr-only"> {dateLabel(date).split(' ').at(-1)}</span>
                </button>
              ))}
            </div>
            <div className="week-legend">
              <strong>Week</strong>
              {entries && (
                <>
                  <span>{open} available</span>
                  <span>{booked} booked</span>
                  {held > 0 && <strong>{held} on hold</strong>}
                </>
              )}
              {entries &&
                entries.length > 0 &&
                days.some(
                  (date) =>
                    !entries.some((row) => localDate(Date.parse(row.startsAt)) === date),
                ) && (
                  <Button
                    variant="ghost"
                    className="empty-switch"
                    aria-expanded={showEmpty}
                    aria-controls="week-days"
                    onClick={() => {
                      selectDay(undefined);
                      setShowEmpty(!showEmpty);
                    }}
                  >
                    {showEmpty ? 'Hide empty days' : 'Show empty days'}
                  </Button>
                )}
            </div>
            <div
              id="week-days"
              className="week-days"
              data-expanded={showEmpty || !!selectedDay}
              style={{
                gridTemplateRows: 'auto repeat(' + axis.times.length + ', minmax(48px,auto))',
              }}
            >
              <div className="time-axis" aria-hidden="true">
                <span>Time</span>
                {axis.times.map((tick, i) => (
                  <span key={i}>{tick}</span>
                ))}
              </div>
              {days.map((date) => {
                const items = (entries ?? []).filter(
                  (s) => localDate(Date.parse(s.startsAt)) === date,
                );
                return (
                  <section
                    key={date}
                    aria-label={dateLabel(date)}
                    data-hidden={!!selectedDay && selectedDay !== date}
                  >
                    <h3 aria-current={date === today ? 'date' : undefined}>
                      {dateLabel(date)}
                    </h3>
                    {entries && entries.length > 0 && !items.length && (
                      <p className="empty-day">No slots</p>
                    )}
                    {items.map((slot) => {
                      const time = timeLabel(slot.startsAt);
                      const style = { gridRow: axis.row(slot.startsAt) };
                      if (slot.patientName !== null)
                        return (
                          <div
                            className="time-tile reserved"
                            style={style}
                            key={slot.id}
                            id={next === slot ? 'next-booking' : undefined}
                            tabIndex={next === slot ? -1 : undefined}
                          >
                            <strong className="tile-time">{time}</strong>
                            <span>
                              {slot.terms
                                ? (slot.terms.location?.name ?? titles[slot.terms.mode])
                                : next === slot
                                  ? 'Next patient'
                                  : 'Booked'}
                            </span>
                            <b>{slot.patientName}</b>
                          </div>
                        );
                      if (slot.held)
                        return (
                          <div className="time-tile on-hold" style={style} key={slot.id}>
                            <strong className="tile-time">{time}</strong>
                            <span>Waitlist hold</span>
                          </div>
                        );
                      if (Date.parse(slot.startsAt) <= now)
                        return (
                          <div className="time-tile elapsed" style={style} key={slot.id}>
                            <strong className="tile-time">{time}</strong>Past
                          </div>
                        );
                      return (
                        <Dialog
                          key={slot.id}
                          title="Withdraw this time?"
                          description="Patients will no longer see this opening. A booked visit cannot be withdrawn."
                          confirm="Withdraw time"
                          cancel="Keep available"
                          destructive
                          onConfirm={() => void save({ id: slot.id })}
                          trigger={
                            <button
                              type="button"
                              className="time-tile available"
                              disabled={refreshing}
                              style={style}
                            >
                              <strong className="tile-time">{time}</strong>
                              <span>Available</span>
                              <span className="withdraw-action">Withdraw</span>
                              <span className="sr-only"> on {dateLabel(date)}</span>
                            </button>
                          }
                        >
                          <div>
                            <Badge>{clinics[clinic]}</Badge>
                            <p>
                              {snapshot?.services
                                ?.flatMap((s) =>
                                  s.options
                                    .filter((o) => slot.optionIds?.includes(o.id))
                                    .map((o) =>
                                      o.mode === 'in_person' ? o.location.name : titles[o.mode],
                                    ),
                                )
                                .join(' · ')}
                            </p>
                            <p>
                              {dateLabel(date)} · {time}
                            </p>
                          </div>
                        </Dialog>
                      );
                    })}
                  </section>
                );
              })}
            </div>
          </section>
        </>
      )}
    </main>
  );
}
