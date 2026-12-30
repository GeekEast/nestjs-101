import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Dialog, Alert, Skeleton } from '@careflow/ui';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Video,
  MapPin,
  CalendarPlus,
} from 'lucide-react';
import type { components } from '@careflow/api-client';
import { fee, SessionChanged } from '../booking';
import { clinics } from './identity';
import {
  type Plan,
  type Plans,
  api,
  addDay,
  dayKey,
  labelDay,
  outside,
  range,
  stamp,
  ReturnDates,
} from './follow-ups';

type Opening = components['schemas']['FollowUpOpening'];
const time = (s: string) =>
  new Date(s).toLocaleTimeString('en-AU', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Australia/Sydney',
  });
const key = (o: Opening) => o.slotId + o.optionId;
const monday = (day: string) => addDay(day, -((new Date(day + 'T00:00Z').getUTCDay() + 6) % 7));
export function BookingHelp({
  p,
  plans,
  onSent,
}: {
  p: Plan;
  plans: Plans;
  onSent?: () => void;
}) {
  if (plans.support) return null;
  if (p.help) return <p className="fu-meta">Reception has your request.</p>;
  return (
    <Dialog
      trigger={
        <Button variant="ghost" disabled={plans.busy}>
          Get booking help
        </Button>
      }
      title="Ask for booking help?"
      description={
        'Reception at ' +
        clinics[plans.member.clinic] +
        ' will see your requested dates, service and clinician.'
      }
      confirm="Request help"
      cancel="Go back"
      onConfirm={() => {
        onSent?.();
        void plans.update(p, { action: 'help' }, 'Request sent to reception.');
      }}
    >
      <ReturnDates plan={p} />
    </Dialog>
  );
}
export function BookReturn({
  p,
  plans,
  updated,
}: {
  p: Plan;
  plans: Plans;
  updated: () => void;
}) {
  const [open, show] = useState(false);
  return (
    <Dialog
      presentation="full"
      open={open}
      onOpenChange={show}
      trigger={
        <Button disabled={plans.busy}>
          <CalendarPlus size={18} aria-hidden />
          {plans.support ? 'Find a time' : 'Book follow-up'}
        </Button>
      }
      title={plans.support ? 'Book for ' + p.patient : 'Book a follow-up'}
      description={p.service + ' · 30 min · ' + clinics[plans.member.clinic] + ' · Sydney time'}
    >
      <Picker p={p} plans={plans} close={() => show(false)} updated={updated} />
    </Dialog>
  );
}
function Picker({
  p,
  plans,
  updated,
  close,
}: {
  p: Plan;
  plans: Plans;
  updated: () => void;
  close: () => void;
}) {
  const today = dayKey();
  const [from, week] = useState(() => monday(p.from < today ? today : p.from));
  const [mode, setMode] = useState(p.modes[0]!);
  const [doctor, choose] = useState(p.doctorId);
  const [day, pick] = useState('');
  const [selected, select] = useState<Opening>();
  const [reviewing, review] = useState(false);
  const { data, isError, isPending, refetch } = useQuery({
    queryKey: ['follow-up-times', plans.member.clinic, p.source, p.revision, from],
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const { response, data } = await api.GET(
        plans.support ? '/support/follow-ups/{id}/times' : '/follow-ups/{id}/times',
        {
          params: { header: plans.header, path: { id: p.source }, query: { from } },
          signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        },
      );
      if ([401, 403].includes(response.status)) throw new SessionChanged();
      if (!response.ok || !Array.isArray(data)) throw Error('Unavailable');
      return data;
    },
  });
  const available = (data ?? []).filter(
    (o) => o.mode === mode && Date.parse(o.startsAt) > Date.now(),
  );
  const options = available.filter((o) => !doctor || o.doctorId === doctor);
  const days = Array.from({ length: 7 }, (_, i) => addDay(from, i));
  const dates = new Set(options.map((o) => dayKey(o.startsAt)));
  const date =
    day && dates.has(day)
      ? day
      : dayKey((options.find((o) => !outside(p, o.startsAt)) ?? options[0])?.startsAt);
  const slots = options.filter((o) => dayKey(o.startsAt) === date);
  const choice = slots.find(
    (o) => selected && key(o) === key(selected) && o.quote === selected.quote,
  );
  function reset() {
    select(undefined);
    pick('');
    review(false);
  }
  function go(n: number) {
    reset();
    week(addDay(from, n));
  }
  async function book(o: Opening) {
    const late = outside(p, o.startsAt);
    const body = {
      patientId: p.patientId,
      revision: p.revision,
      optionId: o.optionId,
      quote: o.quote,
      slotId: o.slotId,
      acceptOutside: late,
    };
    const id = crypto.randomUUID();
    close();
    const ok = await plans.run(
      () =>
        api.POST(plans.support ? '/support/follow-ups/{id}/book' : '/follow-ups/{id}/book', {
          params: {
            header: {
              ...plans.header,
              'x-careflow-portal': plans.support ? 'support' : 'patient',
              'idempotency-key': id,
            },
            path: { id: p.source },
          },
          body,
          signal: AbortSignal.timeout(10000),
        }),
      'Follow-up booked · ' + stamp(o.startsAt) + ' · ' + o.doctor,
    );
    if (ok || !plans.support) updated();
  }
  return (
    <section className="fu fu-picker">
      <div className="fu-columns">
        <div>
          <p className="fu-meta">Recommended by {p.doctor}</p>
          <ReturnDates plan={p} />
          <div className="fu-choice">
            {p.modes.map((m) => (
              <button
                key={m}
                aria-pressed={mode === m}
                onClick={() => {
                  reset();
                  setMode(m);
                }}
              >
                {m === 'video' ? (
                  <>
                    <Video size={18} />
                    Video
                  </>
                ) : (
                  <>
                    <MapPin size={18} />
                    In person
                  </>
                )}
              </button>
            ))}
          </div>
          {p.anyDoctor ? (
            <div className="fu-choice">
              <button
                aria-pressed={!!doctor}
                onClick={() => {
                  reset();
                  choose(p.doctorId);
                }}
              >
                {p.doctor}
              </button>
              <button
                aria-pressed={!doctor}
                onClick={() => {
                  reset();
                  choose('');
                }}
              >
                Any eligible clinician
              </button>
            </div>
          ) : (
            <p className="fu-meta">With {p.doctor}</p>
          )}
          <div className="fu-between">
            <strong>{range({ from, to: days[6]! })}</strong>
            <div className="fu-line">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Previous week"
                disabled={from <= monday(today)}
                onClick={() => go(-7)}
              >
                <ChevronLeft size={18} />
              </Button>
              <Button variant="ghost" size="icon" aria-label="Next week" onClick={() => go(7)}>
                <ChevronRight size={18} />
              </Button>
            </div>
          </div>
          <div className="fu-week">
            {days.map((d, i) => (
              <button
                key={d}
                disabled={!dates.has(d)}
                aria-pressed={date === d && dates.has(d)}
                onClick={() => {
                  reset();
                  pick(d);
                }}
              >
                <small>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]}</small>
                {Number(d.slice(-2))}
                <span className="sr-only">{labelDay(d).slice(labelDay(d).indexOf(' '))}</span>
              </button>
            ))}
          </div>
          {isPending ? (
            <Skeleton variant="section" label="Finding times" />
          ) : isError ? (
            <Alert tone="warning">
              Times unavailable.{' '}
              <Button variant="ghost" onClick={() => void refetch()}>
                Try again
              </Button>
            </Alert>
          ) : !slots.length ? (
            <div className="fu-empty">
              <h3>No times available this week</h3>
              <p>
                Try another week{p.anyDoctor && doctor ? ' or any eligible clinician' : ''}.
              </p>
              <BookingHelp plans={plans} p={p} onSent={close} />
            </div>
          ) : (
            <div className="fu-slots">
              {slots.map((o) => (
                <button
                  key={key(o)}
                  aria-pressed={choice === o}
                  onClick={() => {
                    select(o);
                    review(false);
                  }}
                >
                  <strong>{time(o.startsAt)}</strong>
                  <small>{o.doctor}</small>
                  {o.location && <small>{o.location}</small>}
                </button>
              ))}
            </div>
          )}
        </div>
        <aside className="fu-card">
          <h3 className="cf-heading">Your selection</h3>
          {choice ? (
            <>
              <strong>{stamp(choice.startsAt)}</strong>
              <p>
                {choice.doctor} · {choice.location ?? 'Video'}
              </p>
              {choice.address && <p>{choice.address}</p>}
              <b>{fee(choice.cents)}</b>
              {outside(p, choice.startsAt) && (
                <Alert tone="warning">
                  Outside the recommended dates. You can still book this time. The clinic will
                  see the change.
                </Alert>
              )}
              <Dialog
                open={reviewing}
                onOpenChange={review}
                trigger={
                  <Button disabled={plans.busy}>
                    Review booking <ArrowRight size={17} />
                  </Button>
                }
                title="Review your booking"
                description={
                  p.patient + ' · ' + clinics[plans.member.clinic] + ' · Sydney time'
                }
                confirm="Confirm booking"
                cancel="Change selection"
                onConfirm={() => void book(choice)}
              >
                <strong>
                  {stamp(choice.startsAt)} · {fee(choice.cents)}
                </strong>
                <p>
                  {choice.doctor} · {choice.address ?? 'Video'}
                </p>
                {outside(p, choice.startsAt) && (
                  <Alert tone="warning">Outside the recommended window of {range(p)}.</Alert>
                )}
              </Dialog>
            </>
          ) : (
            <p className="fu-meta">Choose a time to review the visit and fee.</p>
          )}
        </aside>
      </div>
    </section>
  );
}
