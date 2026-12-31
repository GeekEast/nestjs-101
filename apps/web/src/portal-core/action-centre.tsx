import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ArrowLeft, ArrowRight, CheckCheck, RefreshCw } from 'lucide-react';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Button, Skeleton } from '@careflow/ui';
import { currentPortal, type Session } from './identity';
import { labels } from './care-forms';
import './action-centre.css';

type Work = components['schemas']['CareAction'];
type Board = components['schemas']['ActionBoard'];
type Change = components['schemas']['CareRouting'];
type Page = Board & { next?: string };
const api = createApiClient(currentPortal);
const support = currentPortal === 'support';
const stamp = (date: string) =>
  new Date(date).toLocaleString('en-AU', {
    timeZone: 'Australia/Sydney',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
const deadline = (date: string) =>
  new Date(date + 'T00:00:00Z').toLocaleDateString('en-AU', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const types: Record<string, string> = labels;
const stages: Record<string, string> = {
  receipt: 'Awaiting confirmation',
  requested_discussion: 'Discussion requested',
  acknowledged: 'Receipt confirmed',
  discussion: 'Discussion needed',
  contacted: 'Discussion recorded',
  closed: 'Follow-up closed',
  ordered: 'Awaiting result',
  sent: 'Awaiting referral reply',
  received: 'Ready for review',
  shared: 'Review document',
  draft: 'Send referral',
  requested: 'Check request',
  assigned: 'Complete task',
  open: 'Reply or resolve',
};
export const stage = (step: string, patient: boolean) =>
  patient && ['receipt', 'requested_discussion'].includes(step)
    ? 'Confirm receipt'
    : (stages[step] ?? step);
const routing: Record<string, string> = {
  'cover.offer': 'Offered cover',
  'cover.accept': 'Accepted cover',
  'cover.decline': 'Declined cover',
  'cover.revoke': 'Withdrew cover',
  'cover.return': 'Returned item',
  'cover.ended': 'Ended cover',
};
const alerts: Record<string, string> = {
  unowned: 'No active clinician',
  due: 'Overdue',
  expired: 'Cover has lapsed',
  escalated: 'Overdue for two days or more',
};
function nextStep(item: Work, patient: boolean, manager: boolean) {
  if (patient) return item.kind === 'message' ? 'Review reply' : stage(item.step, true);
  if (!manager && item.route === 'offered' && !item.title) return 'Cover requested';
  if (manager && !item.owner) return 'Find cover';
  if (manager && item.route === 'covered') return 'On cover';
  if (manager && item.route === 'offered') return 'Awaiting acceptance';
  if (item.step === 'acknowledged' || item.step === 'contacted') return 'Close follow-up';
  return stage(item.step, false);
}

type Props = {
  member: Session;
  recheck: () => void;
  back: () => void;
  open: (id: string) => void;
};
export function ActionCentre({ member, recheck, back, open }: Props) {
  const manager = member.role === 'admin',
    patient = member.role === 'patient',
    desk = member.role === 'receptionist';
  const [pages, setPages] = useState<string[]>([]);
  const [selected, select] = useState('');
  const [notice, announce] = useState('');
  const [failed, warn] = useState(false);
  const [busy, lock] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const detail = useRef<HTMLElement>(null);
  const client = useQueryClient();
  const header = { 'x-clinic': member.clinic };
  const key = [currentPortal, 'continuity', member.clinic, member.id, member.role];
  const offset = pages.length * 25;
  function check(response: Response) {
    if ([401, 403].includes(response.status)) recheck();
    if (!response.ok) throw Error();
  }
  const query = useQuery({
    queryKey: [...key, 'actions', offset, pages.at(-1)],
    retry: false,
    gcTime: 0,
    refetchInterval: busy ? false : 15000,
    queryFn: async ({ signal }): Promise<Page> => {
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
      if (desk) {
        const result = await api.POST('/support/continuity/board/search', {
          params: { header: { ...header, 'x-careflow-portal': 'support' } },
          body: { status: 'active', limit: 25, after: pages.at(-1) },
          signal: timeout,
        });
        check(result.response);
        if (!result.data) throw Error();
        const { items, total, next } = result.data;
        return {
          items: items.map((i) => ({
            id: i.id,
            kind: i.kind,
            title: i.title,
            patient: i.patient,
            step: i.state,
            revision: i.revision,
            late: false,
            escalated: false,
          })),
          clinicians: [],
          total: total ?? items.length,
          next,
          overdue: 0,
          unowned: 0,
          recalls: 0,
        };
      }
      const result = await api.GET(
        support ? '/support/continuity/actions/board' : '/continuity/actions/board',
        { params: { header, query: { offset } }, signal: timeout },
      );
      check(result.response);
      if (!result.data) throw Error();
      return result.data;
    },
  });
  const board = query.data;
  const chosen = board?.items.find((i) => i.id === selected);
  const active = chosen ?? board?.items[0];
  useEffect(() => {
    (selected ? detail.current : heading.current)?.focus();
  }, [selected, offset]);
  async function route(item: Work, change: Change) {
    if (busy) return;
    lock(true);
    warn(false);
    announce('');
    try {
      const { response } = await api.POST(
        support ? '/support/continuity/actions/{id}' : '/continuity/actions/{id}',
        {
          params: { header, path: { id: item.id } },
          body: change,
          signal: AbortSignal.timeout(12000),
        },
      );
      check(response);
      announce(
        {
          offer: 'Cover offered. The clinician has two hours to respond.',
          accept: 'Cover accepted. Open the item to continue.',
          decline: 'Offer declined.',
          return: 'Item returned.',
          revoke: 'Cover withdrawn.',
          dismiss: 'Reminder read. The item remains open.',
        }[change.action],
      );
      if (['decline', 'return'].includes(change.action)) select('');
    } catch {
      warn(true);
    } finally {
      await client.invalidateQueries({ queryKey: key });
      lock(false);
    }
  }
  const view = patient ? 'visits' : manager || desk ? 'today' : 'history';
  const next = desk ? board?.next : board && board.total > offset + 25 ? 'next' : undefined;
  return (
    <section className="care-inbox action-centre" aria-label="Action centre">
      <div className="care-line">
        <div>
          <h1 ref={heading} tabIndex={-1} className="cf-title">
            Action centre
          </h1>
          <p>
            {manager
              ? 'Manage clinical cover without opening patient information.'
              : desk
                ? 'Reception messages and follow-ups.'
                : patient
                  ? 'Reviews to confirm and messages to check.'
                  : 'Your open work and requests for cover.'}
          </p>
        </div>
        <div className="care-inline">
          <Button variant="secondary" onClick={back} disabled={busy}>
            <ArrowLeft size={16} /> Inbox
          </Button>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Refresh actions"
            disabled={busy || query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={18} />
          </Button>
        </div>
      </div>
      {failed && (
        <Alert tone="warning">
          Change not confirmed. Check the latest assignment before trying again.
        </Alert>
      )}
      {notice && (
        <div role="status">
          <Alert tone="success">{notice}</Alert>
        </div>
      )}
      {query.isError ? (
        <Alert tone="danger">
          Actions unavailable. Try refreshing or return to your inbox.
        </Alert>
      ) : !board ? (
        <Skeleton variant="section" label="Loading actions" />
      ) : (
        <>
          <div className="action-summary care-line">
            <div className="care-inline">
              <strong>{board.total} open</strong>
              {!!board.overdue && <span className="care-late">{board.overdue} overdue</span>}
              {!!board.unowned && <strong>{board.unowned} without cover</strong>}
            </div>
            <Link
              className="practice-link"
              to={'/' + currentPortal + '?clinic=' + member.clinic + '&view=' + view}
            >
              Follow-ups{board.recalls > 0 ? ' (' + board.recalls + ')' : ''}
              <ArrowRight size={16} />
            </Link>
          </div>
          <div className="care-split" data-detail={!!chosen}>
            <aside className="care-stack" aria-label="Open actions">
              <div className="care-list">
                {board.items.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    aria-current={i.id === active?.id ? 'true' : undefined}
                    disabled={busy}
                    onClick={() => {
                      select(i.id);
                      warn(false);
                      announce('');
                    }}
                  >
                    <span className="care-line">
                      <small>
                        {types[i.kind]}
                        {!i.title ? ' · ' + i.id.slice(0, 8) : ''}
                      </small>
                      {i.late && (
                        <span className="care-late">
                          {i.escalated && !patient ? 'Escalated' : 'Overdue'}
                        </span>
                      )}
                    </span>
                    <strong>{i.title ?? i.original}</strong>
                    <span>{nextStep(i, patient, manager)}</span>
                    {(i.patient || i.due) && (
                      <small>
                        {[i.patient, i.due && deadline(i.due)].filter(Boolean).join(' · ')}
                      </small>
                    )}
                  </button>
                ))}
              </div>
              {(!active || pages.length > 0 || next) && (
                <div className="care-line">
                  {pages.length > 0 && (
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => {
                        select('');
                        setPages(pages.slice(0, -1));
                      }}
                    >
                      Previous
                    </Button>
                  )}
                  {next && (
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => {
                        select('');
                        setPages([...pages, next]);
                      }}
                    >
                      Next
                    </Button>
                  )}
                </div>
              )}
              {!active && (
                <div className="care-empty">
                  <CheckCheck />
                  <h2>{offset ? 'End of list' : 'All caught up'}</h2>
                  <p>Check your inbox for earlier conversations.</p>
                </div>
              )}
            </aside>
            {active && (
              <article tabIndex={-1} ref={detail} className="care-detail">
                <div className="action-back">
                  <Button variant="ghost" disabled={busy} onClick={() => select('')}>
                    <ArrowLeft size={16} /> All actions
                  </Button>
                </div>
                <ActionDetail
                  key={active.id + ':' + active.revision}
                  item={active}
                  {...{ manager, patient, desk, open, busy, route }}
                  clinicians={board.clinicians}
                />
              </article>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function ActionDetail({
  item: i,
  manager,
  patient,
  desk,
  open,
  busy,
  route,
  clinicians,
}: {
  item: Work;
  manager: boolean;
  patient: boolean;
  desk: boolean;
  open: Props['open'];
  busy: boolean;
  route: (item: Work, change: Change) => Promise<void>;
  clinicians: Board['clinicians'];
}) {
  const available = clinicians.filter((c) => c.id !== i.originalId && c.id !== i.fallbackId);
  const offered = i.route === 'offered',
    covered = i.route === 'covered';
  const send = (action: Change['action']) =>
    void route(i, {
      action,
      revision: i.revision,
      ...(action === 'dismiss' ? { alert: i.alert } : {}),
    });
  return (
    <>
      <div>
        <div className="care-caption">
          {types[i.kind]} · {i.title ?? i.id.slice(0, 8)}
        </div>
        <h2>{nextStep(i, patient, manager)}</h2>
        {i.patient && <p>{i.patient}</p>}
        {i.due && (
          <p className={i.late ? 'care-late' : ''}>
            {i.late ? 'Overdue since' : 'Due'} {deadline(i.due)} · Sydney time
          </p>
        )}
      </div>
      {!patient && !desk && (
        <>
          <dl className="action-facts">
            <dt>Responsible now</dt>
            <dd>{i.owner ?? 'No active clinician'}</dd>
            {i.original !== i.owner && (
              <>
                <dt>Visit clinician</dt>
                <dd>{i.original}</dd>
              </>
            )}
            {offered && (
              <>
                <dt>Offered to</dt>
                <dd>{i.recipient}</dd>
              </>
            )}
            {i.respondBy && (
              <>
                <dt>Respond by</dt>
                <dd>{stamp(i.respondBy)}</dd>
              </>
            )}
            {i.until && (
              <>
                <dt>Cover ends</dt>
                <dd>{stamp(i.until)} · Sydney</dd>
              </>
            )}
          </dl>
          {i.route === 'expired' && (
            <Alert tone="warning">
              Cover is no longer valid.{' '}
              {i.owner
                ? 'Responsibility has returned to the active clinician.'
                : 'An active clinician needs to accept this item.'}
            </Alert>
          )}
          {i.alert && (
            <div className="care-line action-reminder">
              <div>
                <strong>{alerts[i.alert]}</strong>
                <p>Reading this reminder keeps the item open.</p>
              </div>
              <Button variant="secondary" disabled={busy} onClick={() => send('dismiss')}>
                Mark reminder read
              </Button>
            </div>
          )}
        </>
      )}
      {manager ? (
        offered || covered ? (
          <div className="care-stack">
            <p>
              {covered
                ? 'Withdrawing cover ends access immediately.'
                : 'The offer expires after two hours. Responsibility changes only on acceptance.'}
              {covered && !i.canReturn && ' This item will have no active clinician.'}
            </p>
            <div>
              <Button variant="secondary" disabled={busy} onClick={() => send('revoke')}>
                {covered ? 'Withdraw cover' : 'Withdraw offer'}
              </Button>
            </div>
          </div>
        ) : available.length ? (
          <form
            className="care-stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (busy) return;
              const data = new FormData(event.currentTarget);
              void route(i, {
                action: 'offer',
                to: String(data.get('to')),
                hours: Number(data.get('hours')) as Change['hours'],
                revision: i.revision,
              });
            }}
          >
            <label>
              Offer cover to
              <select name="to" required defaultValue="" disabled={busy}>
                <option value="" disabled>
                  Choose a clinician
                </option>
                {available.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Cover from now
              <select name="hours" defaultValue="24" disabled={busy}>
                {[8, 24, 48].map((h) => (
                  <option key={h} value={h}>
                    {h} hours
                  </option>
                ))}
              </select>
            </label>
            <p>The clinician has two hours to accept. Cover grants access to this item only.</p>
            <div>
              <Button type="submit" disabled={busy}>
                Offer cover
              </Button>
            </div>
          </form>
        ) : (
          <p>No other active clinician is available in this clinic.</p>
        )
      ) : offered && !i.title ? (
        <div className="care-stack">
          <p>
            Accept to take responsibility for this item until cover ends. The rest of the
            patient record stays private.
          </p>
          <div className="care-inline">
            <Button disabled={busy} onClick={() => send('accept')}>
              Accept cover
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => send('decline')}>
              Decline offer
            </Button>
          </div>
        </div>
      ) : (
        i.title && (
          <>
            {i.step === 'requested_discussion' && patient && (
              <p>Your clinician would like to discuss this review with you.</p>
            )}
            <div className="care-inline">
              <Button disabled={busy} onClick={() => open(i.id)}>
                Open item <ArrowRight size={16} />
              </Button>
              {covered && i.canReturn && (
                <Button variant="secondary" disabled={busy} onClick={() => send('return')}>
                  Return item
                </Button>
              )}
            </div>
            {covered && (
              <p>
                {i.canReturn
                  ? 'Returning the item ends your access immediately.'
                  : 'No active clinician is available to take this back. Contact your manager.'}
              </p>
            )}
          </>
        )
      )}
      {!!i.events?.length && (
        <div className="action-log">
          <strong>Recent handovers</strong>
          <ol>
            {i.events.map((e, index) => (
              <li key={index}>
                {routing[e.action] ?? e.action}
                {e.action === 'cover.offer' && e.recipient ? ' to ' + e.recipient : ''}
                <br />
                <small>
                  {e.actor} · {stamp(e.at)} Sydney
                </small>
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}
