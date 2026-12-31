import { Alert, Badge, Button, Card, Skeleton } from '@careflow/ui';
import {
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MailCheck,
  MailWarning,
  MapPin,
  Phone,
  Plus,
  RefreshCcw,
  Search,
  UserRoundCheck,
  Video,
} from 'lucide-react';
import { type ReactNode } from 'react';
import { fee, titles } from '../booking';
import {
  canArrive,
  dateLabel,
  due,
  localDay,
  shift,
  stamp,
  useDesk,
  type Member,
  type Visit,
  type Message,
  type Opening,
} from './desk';

export function State({ error = false, label }: { error?: boolean; label?: string }) {
  const { refresh } = useDesk();
  return error ? (
    <>
      <Alert tone="danger">Could not load clinic information.</Alert>
      <Button onClick={refresh}>Try again</Button>
    </>
  ) : (
    <Skeleton
      variant={label ? 'section' : 'line'}
      label={label ?? 'Loading clinic information'}
    />
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Book({
  patient,
  opening,
  date,
}: {
  patient?: Member;
  opening?: Opening;
  date?: string;
}) {
  const { begin } = useDesk();
  return (
    <Button
      aria-label="Book a visit"
      onClick={() => begin({ kind: 'book', patient, opening, date })}
    >
      <Plus size={18} />{' '}
      <span>
        Book<span className="widecopy"> a visit</span>
      </span>
    </Button>
  );
}
export function Heading({
  title,
  sub,
  children,
}: {
  title: string;
  sub: string;
  children?: ReactNode;
}) {
  return (
    <div className="lead">
      <div>
        <h1 className="cf-title">{title}</h1>
        <p>{sub}</p>
      </div>
      {children}
    </div>
  );
}
export function Person({ p }: { p: Member }) {
  return (
    <span className="person">
      <span aria-hidden className="face">
        {p.name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((n) => n[0])
          .join('')
          .toUpperCase()}
      </span>
      <span>
        <b>{p.name}</b>
        <small>{p.handle}</small>
      </span>
    </span>
  );
}
export function Doctor({ d }: { d: Member }) {
  return (
    <span className="doctor">
      {['doctor', 'second', 'third'].includes(d.handle) && (
        <span aria-hidden className={'portrait ' + d.handle} />
      )}
      <b>{d.name}</b>
    </span>
  );
}
export function Find({
  value,
  onChange,
  label = 'Search by name or username',
}: {
  value: string;
  onChange: (text: string) => void;
  label?: string;
}) {
  return (
    <label className="lookup">
      <Search size={18} />
      <input
        type="search"
        autoComplete="off"
        aria-label={label}
        placeholder={label}
        maxLength={64}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
export function Tabs<T extends string>({
  values,
  choice,
  onChange,
  count,
}: {
  values: readonly T[];
  choice: T;
  onChange: (t: T) => void;
  count?: (t: T) => number;
}) {
  return (
    <div className="tabs">
      {values.map((t) => (
        <button key={t} aria-pressed={t === choice} onClick={() => onChange(t)}>
          {t}
          {count && <span>{count(t)}</span>}
        </button>
      ))}
    </div>
  );
}
export function Week({
  date,
  onChange,
  future = false,
}: {
  date: string;
  onChange: (v: string) => void;
  future?: boolean;
}) {
  const today = localDay(),
    first = shift(date, -((new Date(date).getUTCDay() + 6) % 7));
  return (
    <div className="dates">
      <div className="between">
        <b>
          {dateLabel(first)} – {dateLabel(shift(first, 6))}, {shift(first, 6).slice(0, 4)}
        </b>
        <div className="rowline">
          <button onClick={() => onChange(today)}>Today</button>
          <button
            aria-label="Previous week"
            disabled={future && first <= today}
            onClick={() =>
              onChange(future && shift(date, -7) < today ? today : shift(date, -7))
            }
          >
            <ChevronLeft size={18} />
          </button>
          <button aria-label="Next week" onClick={() => onChange(shift(date, 7))}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <div className="week">
        {Array.from({ length: 7 }, (_, i) => {
          const d = shift(first, i);
          return (
            <button
              key={d}
              disabled={future && d < today}
              aria-label={dateLabel(d).replace(',', '')}
              aria-pressed={date === d}
              onClick={() => onChange(d)}
            >
              <span>{dateLabel(d).slice(0, 3)}</span> <b>{Number(d.slice(-2))}</b>
              {d === today && <i />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
export function Mode({ v }: { v: Visit }) {
  const mode = v.terms?.mode;
  const Icon = mode === 'in_person' ? MapPin : mode === 'phone' ? Phone : Video;
  return (
    <span className="kind">
      {mode ? (
        <>
          <Icon size={15} />
          {titles[mode]}
        </>
      ) : (
        'Consultation'
      )}
    </span>
  );
}
export function Status({ v }: { v: Visit }) {
  if (v.status === 'cancelled') return <Badge tone="danger">Cancelled</Badge>;
  if (v.status === 'completed') return <Badge>Completed</Badge>;
  if (v.status === 'in_progress') return <Badge tone="success">In progress</Badge>;
  if (v.arrived) return <Badge tone="success">{v.called ? 'Called' : 'Waiting'}</Badge>;
  if (due(v)) return <Badge tone="warning">Due</Badge>;
  return <Badge>Booked</Badge>;
}
const mailState = {
  off: 'Email disabled',
  pending: 'Email pending',
  sending: 'Sending email',
  captured: 'Demo email saved',
  uncertain: 'Delivery unconfirmed',
  skipped: 'Email skipped',
};
function Delivery({ v, m }: { v: Visit; m: Message }) {
  const { begin } = useDesk();
  const uncertain = m.email === 'uncertain',
    Glyph = uncertain ? MailWarning : MailCheck;
  return (
    <div className="message">
      <Glyph size={18} />
      <div>
        <b>
          {m.kind === 'day' || m.kind === 'soon' || m.kind === 'recall'
            ? 'Reminder'
            : 'Visit update'}{' '}
          in patient inbox
        </b>
        <small>
          {mailState[m.email]} · {stamp(m.createdAt)}
        </small>
      </div>
      {(uncertain || m.email === 'pending') && (
        <Button variant="ghost" onClick={() => begin({ kind: 'retry', visit: v, message: m })}>
          <RefreshCcw size={15} />
          {uncertain ? 'Check' : 'Retry'}
        </Button>
      )}
    </div>
  );
}
export function Messages({ v }: { v: Visit }) {
  return (
    <>
      {v.messages.map((m) => (
        <Delivery key={m.id} m={m} v={v} />
      ))}
    </>
  );
}
export function Commands({ v }: { v: Visit }) {
  const { begin, visit } = useDesk();
  if (v.status !== 'scheduled')
    return v.invoice ? (
      <Button variant="secondary" onClick={() => visit(v)}>
        View invoice
      </Button>
    ) : null;
  if (v.arrived)
    return (
      <Alert tone="success">
        Checked in. {v.called ? 'Called by the clinician.' : 'Waiting for the clinician.'}
      </Alert>
    );
  const arrival = canArrive(v);
  return (
    <div className="commands">
      {arrival && (
        <Button onClick={() => begin({ kind: 'arrive', visit: v })}>
          <UserRoundCheck size={18} />
          Check in
        </Button>
      )}
      {v.terms && (
        <Button
          variant={arrival ? 'secondary' : 'primary'}
          onClick={() => begin({ kind: 'move', visit: v })}
        >
          <CalendarClock size={18} />
          Reschedule
        </Button>
      )}
      <Button
        variant="ghost"
        className="cancel"
        onClick={() => begin({ kind: 'cancel', visit: v })}
      >
        Cancel visit
      </Button>
    </div>
  );
}
export function Invoice({ v }: { v: Visit }) {
  const { member, begin } = useDesk(),
    i = v.invoice;
  if (!i) return null;
  const manager = member.role === 'admin',
    open = i.review && !i.reviewedAt;
  return (
    <div className="invoice">
      <div className="between">
        <b>{fee(i.cents)}</b>
        <Badge tone={i.status === 'paid' ? 'success' : 'neutral'}>{billingState(v)}</Badge>
      </div>
      {i.stripe && <small>Stripe Sandbox · No simulated refunds</small>}
      {manager && i.stripe && open && i.status === 'paid' && (
        <small>Open Practice management from your profile to review provider refunds.</small>
      )}
      {i.review && (
        <p>
          {open ? 'Review requested' : 'Reviewed'} · {i.review}
        </p>
      )}
      <div className="commands">
        {i.status !== 'refunded' && !open && (
          <Button variant="secondary" onClick={() => begin({ kind: 'review', visit: v })}>
            Request billing review
          </Button>
        )}
        {manager && open && (
          <Button variant="secondary" onClick={() => begin({ kind: 'resolve', visit: v })}>
            Mark reviewed
          </Button>
        )}
        {manager && !i.stripe && i.status === 'paid' && (
          <Button variant="danger" onClick={() => begin({ kind: 'refund', visit: v })}>
            Refund simulated payment
          </Button>
        )}
      </div>
    </div>
  );
}
export function billingState(v: Visit) {
  const i = v.invoice;
  return i?.status === 'refunded'
    ? 'Refunded'
    : i?.status === 'paid'
      ? 'Paid'
      : i?.stripe
        ? 'Checking'
        : 'Unpaid';
}
export function Details({ v }: { v: Visit }) {
  const { patient } = useDesk();
  return (
    <Card className="details">
      <div className="between">
        <Person p={v.patient} />
        <Status v={v} />
      </div>
      <div className="stack">
        <div className="rowline">
          <CalendarDays size={20} />
          <div>
            <b>{stamp(v.startsAt)}</b>
            <small>{v.terms?.serviceName ?? 'Consultation'} · 30 min</small>
          </div>
        </div>
        <div>
          <Mode v={v} />
          {v.terms?.location && (
            <small>
              {v.terms.location.name} · {v.terms.location.address}
            </small>
          )}
        </div>
        <Doctor d={v.doctor} />
        {v.terms && !v.invoice && (
          <div className="between fee">
            <span>Visit fee</span>
            <b>{fee(v.terms.cents)}</b>
          </div>
        )}
      </div>
      <Messages v={v} />
      {v.invoice ? <Invoice v={v} /> : <Commands v={v} />}
      <Button className="patientlink" variant="ghost" onClick={() => patient(v.patient)}>
        View patient
        <ArrowUpRight size={16} />
      </Button>
    </Card>
  );
}
