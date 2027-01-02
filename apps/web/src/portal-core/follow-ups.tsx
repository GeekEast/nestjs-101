import { useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Button, Skeleton } from '@careflow/ui';
import { ArrowLeft, ChevronRight, CalendarRange } from 'lucide-react';
import { SessionChanged } from '../booking';
import { currentPortal, type Session } from './identity';
import './follow-ups.css';

export type Plan = components['schemas']['FollowUpView'];
export type WindowPlan = components['schemas']['ReturnPlan'];
type Change = components['schemas']['FollowUpChange'];
export type Plans = ReturnType<typeof useFollowUps>;
export const api = createApiClient(currentPortal);
const dateKeys = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Australia/Sydney',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export const dayKey = (stamp?: string) => dateKeys.format(stamp ? new Date(stamp) : new Date());
export function addDay(day: string, n: number) {
  const date = new Date(day + 'T00:00Z');
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}
export const labelDay = (key: string) =>
  new Date(key + 'T00:00Z').toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
export const range = (p: Pick<WindowPlan, 'from' | 'to'>) =>
  p.from === p.to ? labelDay(p.from) : labelDay(p.from) + ' – ' + labelDay(p.to);
export const outside = (p: Pick<WindowPlan, 'from' | 'to'>, iso: string) =>
  dayKey(iso) < p.from || dayKey(iso) > p.to;
export const replyBy = (iso: string) =>
  new Date(iso).toLocaleString('en-AU', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Australia/Sydney',
  });
export const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-AU', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Australia/Sydney',
  });
export function useFollowUps(member: Session, checking: boolean, recheck: () => void) {
  const client = useQueryClient();
  const support = currentPortal === 'support';
  const header = { 'x-clinic': member.clinic };
  const key = [currentPortal, 'follow-ups', member.clinic, member.id];
  const result = useQuery({
    queryKey: key,
    enabled: !checking,
    gcTime: 0,
    refetchInterval: 30000,
    queryFn: async ({ signal }) => {
      const { response, data } = await api.GET(
        support ? '/support/follow-ups' : '/follow-ups',
        { params: { header }, signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) },
      );
      if ([401, 403].includes(response.status)) throw new SessionChanged();
      if (response.status === 404) return [];
      if (!response.ok || !Array.isArray(data)) throw Error('Follow-ups unavailable');
      return data;
    },
  });
  const [message, announce] = useState('');
  const [error, fail] = useState('');
  const [writing, setWriting] = useState(false);
  const locked = useRef(false);
  const refresh = () => client.invalidateQueries({ queryKey: key });
  async function run(call: () => Promise<{ response: Response }>, success: string) {
    if (locked.current || checking) return false;
    locked.current = true;
    setWriting(true);
    fail('');
    announce('');
    try {
      const { response } = await call();
      if ([401, 403].includes(response.status)) {
        recheck();
        return false;
      }
      if (!response.ok) {
        fail('The plan or availability changed. Check the latest details before trying again.');
        return false;
      }
      announce(success);
      return true;
    } catch {
      fail(
        'We could not confirm your update. Check the plan and appointments before trying again.',
      );
      return false;
    } finally {
      await refresh();
      void client.invalidateQueries({ queryKey: ['notifications'] });
      if (support) void client.invalidateQueries({ queryKey: ['support', 'day'] });
      setWriting(false);
      locked.current = false;
    }
  }
  const update = (p: Plan, change: Omit<Change, 'revision'>, success: string) =>
    run(
      () =>
        api.POST(support ? '/support/follow-ups/{id}' : '/follow-ups/{id}', {
          params: { header, path: { id: p.source } },
          body: { ...change, revision: p.revision },
          signal: AbortSignal.timeout(10000),
        }),
      success,
    );
  return {
    member,
    header,
    support,
    rows: result.isError || checking ? [] : (result.data ?? []),
    failed: result.isError,
    pending: result.isPending,
    busy: checking || writing || result.isError,
    run,
    update,
    refresh,
    error,
    message,
  };
}
export function Feedback({ plans: p }: { plans: Plans }) {
  return (
    <div role="status" className="fu-feedback">
      {p.failed ? (
        <Alert tone="warning">
          Could not load follow-ups.{' '}
          <Button variant="ghost" onClick={() => void p.refresh()}>
            Try again
          </Button>
        </Alert>
      ) : p.error ? (
        <Alert tone="warning">{p.error}</Alert>
      ) : p.message ? (
        <Alert tone="success">{p.message}</Alert>
      ) : null}
    </div>
  );
}
export function DeclineReason({
  value,
  change,
}: {
  value: Change['reason'];
  change: (reason: Change['reason']) => void;
}) {
  return (
    <label className="fu-field">
      Reason (optional)
      <select
        value={value ?? ''}
        onChange={(e) => change((e.target.value || undefined) as Change['reason'])}
      >
        <option value="">Prefer not to say</option>
        <option value="elsewhere">Booked elsewhere</option>
        <option value="unneeded">No longer needed</option>
      </select>
    </label>
  );
}
export function ReturnDates({ plan }: { plan: WindowPlan }) {
  return (
    <div className="fu-dates">
      <CalendarRange size={18} aria-hidden />
      <strong>{range(plan)}</strong>
    </div>
  );
}
const descriptions: Record<string, string> = {
  requested: 'Follow-up requested',
  edit: 'Plan updated',
  withdraw: 'Plan withdrawn',
  reopen: 'Reopened with patient agreement',
  help: 'Patient requested booking help',
  review: 'Clinician review requested',
  decline: 'Patient declined',
  callback: 'Callback agreed',
  unreachable: 'Unable to reach patient',
  booked: 'Visit booked',
  rescheduled: 'Visit rescheduled',
  cancelled: 'Visit cancelled · plan reopened',
  completed: 'Visit completed',
};
export function status(p: Plan) {
  if (p.state === 'booked' && p.startsAt && outside(p, p.startsAt)) return 'Outside dates';
  if (p.state !== 'open')
    return {
      completed: 'Completed',
      booked: 'Booked',
      declined: 'Declined',
      withdrawn: 'Withdrawn',
    }[p.state];
  if (p.review) return 'Needs review';
  if (p.callback) return p.callback > dayKey() ? 'Callback scheduled' : 'Call back';
  if (p.help) return 'Help requested';
  if (p.to < dayKey()) return 'Overdue';
  return 'To book';
}
export function FollowUpBoard({
  plans,
  actions,
}: {
  plans: Plans;
  actions: (p: Plan) => ReactNode;
}) {
  const [id, choose] = useState('');
  const [filter, setFilter] = useState('');
  const today = dayKey();
  const labels = Array.from(new Set(plans.rows.map(status)));
  const list = plans.rows.filter((p) => !filter || status(p) === filter);
  const scheduled = (p: Plan) => plans.support && p.callback && p.callback > today;
  const rows = [...list.filter((p) => !scheduled(p)), ...list.filter(scheduled)];
  const selected = rows.find((p) => p.source === id) ?? rows[0];
  const active = Boolean(id && id === selected?.source);
  return (
    <section className="fu">
      <Feedback plans={plans} />
      {plans.pending ? (
        <Skeleton variant="section" label="Loading follow-ups" />
      ) : (
        <div className="fu-board" data-detail={active}>
          <div className="fu-list">
            <div className="fu-between">
              <h2 className="cf-heading">{plans.support ? 'Recall queue' : 'Follow-ups'}</h2>
              <select
                aria-label="Filter follow-ups"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  choose('');
                }}
              >
                <option value="">{plans.support ? 'All reasons' : 'All plans'}</option>
                {Array.from(new Set([...labels, ...(filter ? [filter] : [])])).map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            </div>
            {!rows.length && (
              <p className="fu-meta">
                {filter
                  ? 'No matching follow-ups.'
                  : plans.support
                    ? 'No patients need a call right now.'
                    : 'No follow-up plans yet.'}
              </p>
            )}
            {rows.map((p, i) => (
              <div key={p.source}>
                {scheduled(p) && (!i || !scheduled(rows[i - 1]!)) && (
                  <h3 className="fu-sub">Scheduled callbacks</h3>
                )}
                <button
                  className="fu-row"
                  aria-pressed={p === selected}
                  onClick={() => choose(p.source)}
                >
                  <span className="fu-name">
                    <strong>{p.patient}</strong>
                    <small>
                      {plans.support ? p.doctor + ' · ' : ''}
                      {p.callback ? 'Call ' + labelDay(p.callback) : 'Due ' + labelDay(p.to)}
                    </small>
                  </span>
                  <span
                    className="fu-tag"
                    data-warn={(p.state === 'open' && p.to < today) || p.review}
                  >
                    {status(p)}
                  </span>
                  <ChevronRight size={17} aria-hidden />
                </button>
              </div>
            ))}
          </div>
          {selected && (
            <div className="fu-case" key={selected.source + ':' + selected.revision}>
              <div className="fu-back">
                <Button variant="ghost" onClick={() => choose('')}>
                  <ArrowLeft size={18} />
                  Follow-ups
                </Button>
              </div>
              <div className="fu-card">
                <div className="fu-between">
                  <h2 className="cf-heading">{selected.patient}</h2>
                  <b className="fu-tag">{status(selected)}</b>
                </div>
                {selected.help && <Alert>The patient asked for help finding a time.</Alert>}
                {selected.review && (
                  <Alert tone="warning">Reception requested clinician review.</Alert>
                )}
                <dl className="fu-facts">
                  <dt>Recommended</dt>
                  <dd>{range(selected)}</dd>
                  <dt>Service</dt>
                  <dd>{selected.service}</dd>
                  <dt>Clinician</dt>
                  <dd>{selected.anyDoctor ? 'Any eligible clinician' : selected.doctor}</dd>
                  <dt>Visit type</dt>
                  <dd>
                    {selected.modes
                      .map((m) => (m === 'video' ? 'Video' : 'In person'))
                      .join(' or ')}
                  </dd>
                  {selected.startsAt && (
                    <>
                      <dt>Booked</dt>
                      <dd>
                        {stamp(selected.startsAt)} · {selected.bookedWith}
                      </dd>
                    </>
                  )}
                </dl>
                {actions(selected)}
                <h3 className="fu-sub">{plans.support ? 'Contact history' : 'Plan history'}</h3>
                {selected.events.map((e, i) => (
                  <div key={i} className="fu-event">
                    <small>{stamp(e.at)}</small>
                    <div>
                      {descriptions[e.action] ?? e.action}
                      {e.byReception ? ' · Reception' : ''}
                      {e.reason === 'elsewhere'
                        ? ' · Booked elsewhere'
                        : e.reason === 'unneeded'
                          ? ' · No longer needed'
                          : ''}
                      {e.callback ? ' · ' + labelDay(e.callback) : ''}
                      {e.outside ? ' · Outside suggested dates' : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
