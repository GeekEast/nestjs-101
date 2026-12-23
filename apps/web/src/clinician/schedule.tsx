import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, Dialog, SelectField, Skeleton } from '@careflow/ui';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { clinics, type Session } from '../patient/identity';
import { SessionChanged } from '../patient/schedule';
import { week, change, type Edit, type Entry } from './availability';
import { boundaries, dateLabel, localDate, monday, shift, timeLabel } from './calendar';
import './schedule.css';

type Notice = { tone: 'success' | 'warning' | 'danger'; text: string };
function AddAvailability({
  days,
  entries,
  submit,
  close,
}: {
  days: string[];
  entries: Entry[];
  submit: (edit: Edit) => void;
  close: () => void;
}) {
  const now = Date.now();
  const today = localDate(now);
  const [date, setDate] = useState(days.find((d) => d > today) ?? today);
  const options = boundaries(date).filter((v) => Date.parse(v) > now);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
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
      <div className="range-fields">
        <SelectField
          label="Date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setStart('');
            setEnd('');
          }}
        >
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
                setStart(e.target.value);
                setEnd('');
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
              onChange={(e) => setEnd(e.target.value)}
            >
              {ends.map((s) => (
                <option value={s} key={s}>
                  {timeLabel(s)}
                  {localDate(Date.parse(s)) !== date ? ' next day' : ''}
                </option>
              ))}
            </SelectField>
            <Button disabled={overlaps} onClick={() => submit({ startsAt, endsAt })}>
              Publish {count} {count === 1 ? 'slot' : 'slots'}
            </Button>
          </>
        )}
      </div>
      {!starts.length ? (
        <Alert>No future times remain on this date.</Alert>
      ) : overlaps ? (
        <Alert tone="warning">This range overlaps your schedule. Choose another time.</Alert>
      ) : (
        <p>Patients can book these 30-minute slots as soon as you publish.</p>
      )}
    </Card>
  );
}

export function ClinicianSchedule({
  practitioner,
  recheck,
}: {
  practitioner: Session;
  recheck: () => void;
}) {
  const now = Date.now();
  const today = localDate(now);
  const current = monday(today);
  const [from, setFrom] = useState(() => {
    const value = new URLSearchParams(location.search).get('week');
    return value &&
      /^\d{4}-\d\d-\d\d$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      monday(value) === value
      ? value
      : current;
  });
  const [revision, refresh] = useState(0);
  const [entries, setEntries] = useState<Entry[]>();
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const busy = useRef(false);
  const active = useRef(false);
  const days = Array.from({ length: 7 }, (_, i) => shift(from, i));
  const booked = entries?.filter((e) => e.patientName !== null).length ?? 0;
  const open =
    entries?.filter((e) => e.patientName === null && Date.parse(e.startsAt) > now).length ?? 0;
  const clinic = practitioner.clinic;

  useEffect(() => {
    const ctrl = new AbortController();
    active.current = true;
    week(clinic, from, ctrl.signal)
      .then((rows) => {
        if (!ctrl.signal.aborted) setEntries(rows);
      })
      .catch((error) => {
        if (ctrl.signal.aborted) return;
        if (error instanceof SessionChanged) recheck();
        else setFailed(true);
      });
    return () => {
      active.current = false;
      ctrl.abort();
    };
  }, [clinic, from, revision, recheck]);

  function load(date: string, message?: Notice) {
    setEditing(false);
    setEntries(undefined);
    setFailed(false);
    setNotice(message);
    const url = new URL(location.href);
    if (date === current) url.searchParams.delete('week');
    else url.searchParams.set('week', date);
    history.replaceState(null, '', url);
    setFrom(date);
    refresh((n) => n + 1);
  }
  async function save(edit: Edit) {
    if (busy.current) return;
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
  return (
    <main className="clinician-schedule">
      <div className="schedule-tools schedule-heading">
        <div>
          <p className="clinician-name">
            {practitioner.name} · {clinics[clinic]}
          </p>
          <h1 className="cf-title">My schedule</h1>
          <p>
            <Clock3 size={16} aria-hidden /> Sydney time · 30-minute visits
          </p>
        </div>
        <Button
          disabled={!entries || saving || editing || from < current}
          onClick={() => setEditing(true)}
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
          <Button variant="ghost" disabled={saving} onClick={() => load(current)}>
            <CalendarDays size={16} aria-hidden />
            Today
          </Button>
          <Button variant="secondary" disabled={saving} onClick={() => load(from)}>
            <RefreshCw size={16} aria-hidden />
            Refresh
          </Button>
        </div>
      </div>
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {failed ? (
        <Card className="schedule-error">
          <Alert tone="danger">We could not load your schedule.</Alert>
          <Button onClick={() => load(from, notice)}>Try again</Button>
        </Card>
      ) : saving || !entries ? (
        <Skeleton label={saving ? 'Saving changes' : 'Loading schedule'} />
      ) : (
        <>
          {editing && (
            <AddAvailability
              entries={entries}
              days={days}
              submit={(edit) => void save(edit)}
              close={() => setEditing(false)}
            />
          )}
          <Card className="week-board" aria-label="Weekly schedule">
            <div className="week-legend">
              <span>{open} available</span>
              <span>{booked} booked</span>
            </div>
            {entries.length === 0 && (
              <p className="week-empty">No times published this week.</p>
            )}
            <div className="week-days">
              {days.map((date) => {
                const items = entries.filter((s) => localDate(Date.parse(s.startsAt)) === date);
                return (
                  <section key={date} aria-label={dateLabel(date)}>
                    <h3 aria-current={date === today ? 'date' : undefined}>
                      {dateLabel(date)}
                    </h3>
                    {!items.length && <p className="empty-day">No slots</p>}
                    {items.map((slot) => {
                      const time = timeLabel(slot.startsAt);
                      if (slot.patientName !== null)
                        return (
                          <div className="time-tile reserved" key={slot.id}>
                            <strong>{time}</strong>
                            <span>Booked</span>
                            <b>{slot.patientName}</b>
                          </div>
                        );
                      if (Date.parse(slot.startsAt) <= now)
                        return (
                          <div className="time-tile elapsed" key={slot.id}>
                            <strong>{time}</strong>Past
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
                              aria-label={'Withdraw ' + time + ' on ' + dateLabel(date)}
                            >
                              <strong>{time}</strong>
                              <span>Available</span>
                              <span className="withdraw-action">Withdraw</span>
                            </button>
                          }
                        >
                          <div>
                            <Badge>{clinics[clinic]}</Badge>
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
          </Card>
        </>
      )}
    </main>
  );
}
