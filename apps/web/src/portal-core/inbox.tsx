import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createApiClient, type components } from '@careflow/api-client';
import { Button, Alert, Skeleton } from '@careflow/ui';
import { ArrowLeft, Plus, Inbox as Tray, RefreshCw } from 'lucide-react';
import { Compose, Respond, labels } from './care-forms';
import { currentPortal, type Session } from './identity';
import './inbox.css';

type Item = components['schemas']['CareItem'];
type Props = { member: Session; checking: boolean; recheck: () => void };
const api = createApiClient(currentPortal);
const support = currentPortal === 'support';
const stamp = (s: string) =>
  new Date(s).toLocaleString('en-AU', {
    timeZone: 'Australia/Sydney',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const closed = ['approved', 'declined', 'cancelled', 'resolved', 'completed', 'reviewed'];
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
const late = (i: Item) => i.due && i.due < today() && !closed.includes(i.state);
function download(body: string) {
  const url = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'careflow-report.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const entriesPath = support ? '/support/continuity/{id}' : '/continuity/{id}';
const boardPath = support ? '/support/continuity' : '/continuity';
export function Inbox(props: Props) {
  if (props.checking) return <Skeleton variant="section" label="Checking access" />;
  return <InboxView key={props.member.id + props.member.clinic} {...props} />;
}
function InboxView({ member, recheck }: Props) {
  const [selected, select] = useState(''),
    [kind, filter] = useState(''),
    [status, show] = useState(member.role === 'patient' ? 'all' : 'active');
  const [term, search] = useState(''),
    [problem, fail] = useState(''),
    [busy, lock] = useState(false),
    [medicine, pick] = useState<string>();
  const writing = useRef(false);
  const key = [currentPortal, 'continuity', member.clinic, member.id];
  const client = useQueryClient();
  const header = { 'x-clinic': member.clinic };
  function check(r: Response) {
    if ([401, 403].includes(r.status)) recheck();
    if (!r.ok) throw Error();
  }
  const board = useQuery({
    queryKey: key,
    gcTime: 0,
    // Avoid replacing a reply in progress. The revision check rejects a stale decision.
    refetchInterval: selected ? false : 15000,
    refetchOnWindowFocus: !selected,
    retry: false,
    queryFn: async ({ signal }) => {
      const { response, data } = await api.GET(boardPath, {
        params: { header },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      check(response);
      if (!data) throw Error();
      return data;
    },
  });
  const data = board.data;
  const item = data?.items.find((i) => i.id === selected);
  const entries = useQuery({
    queryKey: [...key, selected, item?.revision],
    enabled: !!item,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await api.GET(entriesPath, {
        params: { header, path: { id: selected } },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      check(result.response);
      if (!result.data) throw Error();
      return result.data;
    },
  });
  const refresh = () => client.invalidateQueries({ queryKey: key });
  function open(id: string, med?: string) {
    pick(med);
    fail('');
    select(id);
    window.scrollTo(0, 0);
  }
  async function save(call: () => Promise<{ response: Response }>, id: string) {
    if (writing.current) return;
    writing.current = true;
    lock(true);
    fail('');
    try {
      const { response } = await call();
      check(response);
      await refresh();
      open(id);
      show('all');
      filter('');
      search('');
    } catch {
      fail(
        'Could not confirm the change. Refresh and check the latest entry before trying again.',
      );
    } finally {
      writing.current = false;
      lock(false);
    }
  }
  if (board.isError)
    return (
      <Alert tone="danger">
        Inbox unavailable.{' '}
        <Button variant="secondary" onClick={() => void refresh()}>
          Try again
        </Button>
      </Alert>
    );
  if (!data) return <Skeleton variant="section" label="Loading inbox" />;
  const { items, staff, visits } = data;
  const visible = items.filter(
    (i) =>
      (!kind || kind === i.kind) &&
      (status === 'all' ||
        (status === 'unread'
          ? i.unread
          : status === 'overdue'
            ? late(i)
            : status === 'mine'
              ? i.assigned === member.id && !closed.includes(i.state)
              : !closed.includes(i.state))) &&
      [i.title, i.patient, i.doctor].join(' ').toLowerCase().includes(term.toLowerCase()),
  );
  const patient = member.role === 'patient',
    doctor = member.role === 'practitioner';
  const newItem = selected === 'new';
  return (
    <section className="care-inbox" aria-label="Care inbox">
      <div className="care-line">
        <div>
          <h1 className="cf-title">
            {support ? 'Reception inbox' : doctor ? 'Clinical inbox' : 'My inbox'}
          </h1>
          <p>
            {items.filter((i) => i.unread).length} unread ·{' '}
            {items.filter((i) => late(i)).length} overdue · Sydney time
          </p>
        </div>
        <div className="care-inline">
          <Button
            size="icon"
            variant="ghost"
            aria-label="Refresh inbox"
            disabled={busy}
            onClick={() => void refresh()}
          >
            <RefreshCw size={18} />
          </Button>
          {!support && !!visits.length && (
            <Button disabled={busy || newItem} onClick={() => open('new')}>
              <Plus size={17} /> New
            </Button>
          )}
        </div>
      </div>
      {problem && <Alert tone="danger">{problem}</Alert>}
      <div className="care-split" data-detail={!!selected}>
        <aside className="care-stack">
          <input
            type="search"
            aria-label="Search inbox"
            placeholder={
              patient ? 'Search by subject or clinician' : 'Search by subject or patient'
            }
            value={term}
            onChange={(e) => search(e.target.value)}
          />
          <div className="care-inline">
            <select
              aria-label="Filter by status"
              value={status}
              onChange={(e) => show(e.target.value)}
            >
              <option value="active">Open</option>
              <option value="unread">Unread</option>
              <option value="all">All states</option>
              {doctor && <option value="mine">Assigned to me</option>}
              {!support && <option value="overdue">Overdue</option>}
            </select>
            {!support && (
              <select
                aria-label="Filter by type"
                value={kind}
                onChange={(e) => filter(e.target.value)}
              >
                <option value="">All types</option>
                {Object.entries(labels)
                  .filter(([k]) => (patient ? k !== 'task' : k !== 'reception'))
                  .map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
              </select>
            )}
          </div>
          <div className="care-list">
            {visible.map((i) => (
              <button
                key={i.id}
                disabled={busy}
                type="button"
                aria-current={selected === i.id ? 'true' : undefined}
                onClick={() => open(i.id)}
              >
                <span className="care-line">
                  <span className="care-caption">
                    {i.unread && <b>Unread · </b>}
                    {labels[i.kind]}
                  </span>
                  <span className={late(i) ? 'care-late' : 'care-caption'}>
                    {late(i) ? 'Overdue' : i.state}
                  </span>
                </span>
                <strong>{i.title}</strong>
                <small>
                  {patient ? i.doctor : i.patient} · {stamp(i.updated)}
                </small>
              </button>
            ))}
          </div>
          {!visible.length && (
            <p>
              {!visits.length && !support && !items.length
                ? 'After a completed visit you can contact the clinic here.'
                : 'No items match this view.'}
            </p>
          )}
          {patient && !!data.medicines.length && (
            <div className="care-stack">
              <h2>My medicines</h2>
              {data.medicines.map((m) => (
                <div className="care-stack" key={m.id}>
                  <strong>{m.name}</strong>
                  <small>
                    {m.detail} · {m.status}
                  </small>
                  {m.status === 'active' && !!visits.length && (
                    <Button
                      disabled={busy}
                      variant="secondary"
                      onClick={() => open('new', m.id)}
                    >
                      Request renewal
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </aside>
        <article className="care-detail">
          {selected && (
            <div>
              <Button variant="ghost" disabled={busy} onClick={() => open('')}>
                <ArrowLeft size={16} /> Inbox
              </Button>
            </div>
          )}
          {newItem ? (
            <Compose
              key={medicine ?? 'new'}
              member={member}
              board={data}
              initial={medicine}
              busy={busy}
              send={(body) =>
                void save(
                  () =>
                    api.POST('/continuity', {
                      params: { header },
                      body,
                      signal: AbortSignal.timeout(12000),
                    }),
                  body.id,
                )
              }
            />
          ) : item ? (
            <div className="care-stack">
              <div>
                <span className="care-caption">
                  {labels[item.kind]} · {item.state}
                </span>
                <h2>{item.title}</h2>
                <p>{visits.find((v) => v.id === item.visit)?.name ?? item.patient}</p>
                {item.due && (
                  <p className={late(item) ? 'care-late' : ''}>
                    Due {item.due}{' '}
                    {item.assigned &&
                      ' · ' +
                        (staff.find((s) => s.id === item.assigned)?.name ??
                          'Unavailable clinician')}
                  </p>
                )}
              </div>
              {entries.isError ? (
                <Alert tone="danger">Messages unavailable. Try refreshing.</Alert>
              ) : !entries.data ? (
                <Skeleton variant="section" label="Loading conversation" />
              ) : (
                <>
                  {entries.data.map((e) => (
                    <div key={e.revision} className="care-entry">
                      <small>
                        {e.author} · {stamp(e.at)} · {e.action}
                      </small>
                      {e.body && <div>{e.body}</div>}
                      {item.kind === 'document' && e.revision === 1 && (
                        <Button variant="secondary" onClick={() => download(e.body)}>
                          Download text
                        </Button>
                      )}
                    </div>
                  ))}
                  {patient && item.state === 'received' && <p>Awaiting clinician review.</p>}
                  {item.unread && (
                    <div>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          void save(
                            () =>
                              api.POST(entriesPath, {
                                params: { header, path: { id: item.id } },
                                body: { action: 'read', revision: item.revision },
                              }),
                            item.id,
                          )
                        }
                      >
                        Mark as read
                      </Button>
                    </div>
                  )}
                  <Respond
                    key={item.id + ':' + item.revision}
                    member={member}
                    item={item}
                    board={data}
                    busy={busy}
                    send={(body) =>
                      void save(
                        () =>
                          api.POST(entriesPath, {
                            params: { header, path: { id: item.id } },
                            body,
                            signal: AbortSignal.timeout(12000),
                          }),
                        item.id,
                      )
                    }
                  />
                </>
              )}
            </div>
          ) : (
            <div className="care-empty">
              <Tray size={32} />
              <h2>{selected ? 'Item unavailable' : 'Select an item'}</h2>
              <p>
                {support
                  ? 'Only administrative conversations appear here.'
                  : doctor
                    ? 'Review messages, results and outstanding tasks.'
                    : 'Choose a conversation or start one after a visit.'}
              </p>
            </div>
          )}
        </article>
      </div>
    </section>
  );
}
