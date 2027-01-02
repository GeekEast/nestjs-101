import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { createApiClient, type components } from '@careflow/api-client';
import { Button, Alert, Skeleton } from '@careflow/ui';
import { ArrowLeft, Plus, Inbox as Tray, RefreshCw } from 'lucide-react';
import { Compose, Respond, labels, type Drafts, type Draft } from './care-forms';
import type { ComponentType } from 'react';
import { currentPortal, type Session } from './identity';
import './inbox.css';
import { ActionCentre, stage } from './action-centre';

type Item = components['schemas']['CareItem'];
type Search = components['schemas']['CareSearch'];
type Board = components['schemas']['CareBoard'];
type Action = components['schemas']['CareChange']['action'];
export type FileProps = {
  member: Session;
  board: Board;
  more: (cursor: string) => Promise<Board>;
  back: () => void;
  recheck: () => void;
};
type Props = {
  VisitFiles?: ComponentType<FileProps>;
  member: Session;
  checking: boolean;
  recheck: () => void;
};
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
const late = (i: Item) =>
  i.due &&
  i.due < today() &&
  (i.tracking ? i.tracking !== 'closed' : !closed.includes(i.state));
function download(body: string) {
  const url = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'careflow-report.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function entryLabel(action: string) {
  const labels: Record<string, string> = {
    reviewDiscussion: 'Discussion requested with review',
    chase: 'Follow-up attempt',
    acknowledge: 'Receipt confirmed',
    discuss: 'Discussion requested',
    contact: 'Discussion recorded',
    close: 'Follow-up closed',
  };
  return labels[action] ?? action;
}
const entriesPath = support ? '/support/continuity/{id}' : '/continuity/{id}';
const boardPath = support ? '/support/continuity' : '/continuity';
const searchPath = support ? '/support/continuity/board/search' : '/continuity/board/search';

// The previous API is still served during independent deployments.
function legacyBoard(board: Board, query: Search, actor: string): Board {
  const { kind, status, search, selected } = query;
  const items = board.items.filter(
    (i) =>
      (!kind || kind === i.kind) &&
      (status === 'all' ||
        (status === 'unread'
          ? i.unread
          : status === 'overdue'
            ? late(i)
            : status === 'mine'
              ? i.assigned === actor && !closed.includes(i.state)
              : !closed.includes(i.state))) &&
      [i.title, i.patient, i.doctor]
        .join(' ')
        .toLowerCase()
        .includes(search?.toLowerCase() ?? ''),
  );
  return {
    ...board,
    items,
    total: items.length,
    focused: board.items.find((i) => i.id === selected),
    unread: board.items.filter((i) => i.unread).length,
    overdue: board.items.filter(late).length,
  };
}

export function Inbox(props: Props) {
  const { clinic, role, id } = props.member;
  return <InboxView key={JSON.stringify([clinic, role, id])} {...props} />;
}
function InboxView({ member, checking, recheck, VisitFiles }: Props) {
  const [selected, select] = useState(''),
    [kind, filter] = useState<Search['kind']>(),
    [status, show] = useState<Search['status']>(member.role === 'patient' ? 'all' : 'active');
  const [term, search] = useState(''),
    [problem, fail] = useState(''),
    [busy, lock] = useState(false),
    [medicine, pick] = useState<string>();
  const [files, showFiles] = useState(false);
  const [centre, showCentre] = useState(false);
  const writing = useRef(false);
  const [drafts, setDrafts] = useState<Record<string, Drafts>>({});
  const [pages, page] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const heading = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const focus = useRef<'detail' | 'page' | 'return' | null>(null);
  const key = [currentPortal, 'continuity', member.clinic, member.id, member.role];
  const client = useQueryClient();
  const header = { 'x-clinic': member.clinic };
  const newItem = selected === 'new';
  useEffect(() => {
    if (term.trim() === query) return;
    const timer = setTimeout(() => {
      setQuery(term.trim());
      page([]);
    }, 250);
    return () => clearTimeout(timer);
  }, [query, term]);
  function edit(id: string, action: Action, draft?: Draft) {
    setDrafts((all) => {
      const changes = { ...all[id] };
      if (draft) changes[action] = draft;
      else delete changes[action];
      const next = { ...all };
      if (Object.keys(changes).length) next[id] = changes;
      else delete next[id];
      return next;
    });
  }
  function forget(id: string) {
    setDrafts((all) => {
      if (!all[id]) return all;
      const next = { ...all };
      delete next[id];
      return next;
    });
  }
  function check(r: Response, id?: string) {
    if ([401, 403, 404].includes(r.status)) {
      if (r.status === 404 && id) forget(id);
      else setDrafts({});
      if (r.status !== 404) recheck();
    }
    if (!r.ok) throw Error();
  }
  const request: Search = {
    limit: 25,
    status,
    kind,
    after: pages.at(-1),
    search: query || undefined,
    selected: newItem ? undefined : selected || undefined,
  };
  async function fetchBoard(body: Search, signal: AbortSignal) {
    const result = await api.POST(searchPath, { params: { header }, body, signal });
    if (result.response.status === 404) {
      const legacy = await api.GET(boardPath, { params: { header }, signal });
      check(legacy.response);
      if (!legacy.data) throw Error();
      return legacyBoard(legacy.data, body, member.id);
    }
    check(result.response);
    if (!result.data) throw Error();
    return result.data;
  }
  const board = useQuery({
    queryKey: [...key, 'board', request],
    enabled: !checking,
    placeholderData: keepPreviousData,
    gcTime: 0,
    // Avoid replacing a reply in progress. The revision check rejects a stale decision.
    refetchInterval: selected
      ? member.role === 'practitioner' && !newItem
        ? 10000
        : false
      : 15000,
    refetchOnWindowFocus: !selected || member.role === 'practitioner',
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await fetchBoard(
        request,
        AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      );
      // A selected object is independently scoped even when no longer on this page.
      const id = request.selected;
      if (
        !signal.aborted &&
        id &&
        result.focused?.id !== id &&
        !result.items.some((i) => i.id === id)
      )
        forget(id);
      return result;
    },
  });
  const data = board.data;
  const item =
    data?.focused?.id === selected ? data.focused : data?.items.find((i) => i.id === selected);
  const entries = useInfiniteQuery({
    queryKey: [...key, selected, item?.revision],
    enabled: !!item && !checking && !board.isPlaceholderData,
    gcTime: 0,
    retry: false,
    initialPageParam: 0,
    queryFn: async ({ signal, pageParam }) => {
      const result = await api.GET(entriesPath, {
        params: {
          header,
          path: { id: selected },
          query: { limit: 26, before: pageParam || undefined },
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      check(result.response, selected);
      if (!result.data) throw Error();
      // Legacy deployments return the entire thread and ignore the cursor. Keep it intact,
      // including an exactly 26-entry thread where the second request repeats the first.
      const rows = pageParam
        ? result.data.filter((entry) => entry.revision < pageParam)
        : result.data;
      return rows.length === 26
        ? { entries: rows.slice(1), before: rows[1].revision }
        : { entries: rows, before: undefined };
    },
    getNextPageParam: (last) => last.before,
    select: ({ pages }) => [...pages].reverse().flatMap((p) => p.entries),
  });
  useLayoutEffect(() => {
    if (checking || !focus.current || !data || board.isPlaceholderData) return;
    if (focus.current === 'detail') {
      const target = heading.current?.querySelector('h2');
      if (target) {
        target.tabIndex = -1;
        target.focus();
      }
    } else {
      const first = list.current?.querySelector('button');
      const target =
        focus.current === 'return' && opener.current?.isConnected ? opener.current : first;
      (target ?? searchField.current)?.focus();
    }
    focus.current = null;
  }, [selected, data, checking, board.isPlaceholderData]);
  const refresh = () => client.invalidateQueries({ queryKey: key });
  function open(id: string, trigger?: HTMLElement, med?: string) {
    if (trigger) opener.current = trigger;
    focus.current = id ? 'detail' : 'return';
    pick(med);
    fail('');
    select(id);
  }
  async function save(
    call: () => Promise<{ response: Response }>,
    id: string,
    action?: Action,
  ) {
    if (writing.current) return;
    writing.current = true;
    lock(true);
    fail('');
    try {
      const { response } = await call();
      check(response, id);
      if (action) edit(id, action);
      await refresh();
      open(id);
      page([]);
      show('all');
      filter(undefined);
      search('');
      setQuery('');
    } catch {
      if (action && drafts[id]?.[action]) {
        // A lost response can be a committed write. Make a deliberate review mandatory.
        setDrafts((all) => {
          const draft = all[id]?.[action];
          return draft
            ? { ...all, [id]: { ...all[id], [action]: { ...draft, revision: null } } }
            : all;
        });
        await refresh();
        return;
      }
      fail(
        'Could not confirm the change. Refresh and check the latest entry before trying again.',
      );
    } finally {
      writing.current = false;
      lock(false);
    }
  }
  const title = support
    ? 'Reception inbox'
    : member.role === 'practitioner'
      ? 'Clinical inbox'
      : 'My inbox';
  if (checking || (!data && !board.isError))
    return (
      <section className="care-inbox" aria-label="Care inbox" data-loading="">
        <h1 className="cf-title">{title}</h1>
        <Skeleton variant="rows" label={checking ? 'Checking access' : 'Loading inbox'} />
      </section>
    );
  if (board.isError || !data)
    return (
      <Alert tone="danger">
        Inbox unavailable.{' '}
        <Button variant="secondary" onClick={() => void refresh()}>
          Try again
        </Button>
      </Alert>
    );
  if (files && VisitFiles && member.clinicalFiles && !support)
    return (
      <VisitFiles
        member={member}
        recheck={recheck}
        board={data}
        more={(visitAfter) => fetchBoard({ limit: 1, visitAfter }, AbortSignal.timeout(10000))}
        back={() => {
          showFiles(false);
          requestAnimationFrame(() => document.getElementById('open-files')?.focus());
        }}
      />
    );
  if (centre && !selected)
    return (
      <ActionCentre
        member={member}
        recheck={recheck}
        open={open}
        back={() => {
          showCentre(false);
          open('');
        }}
      />
    );
  const { items, staff, visits } = data;
  const patient = member.role === 'patient',
    doctor = member.role === 'practitioner';
  return (
    <section className="care-inbox" aria-label="Care inbox">
      <div className="care-line">
        <div>
          <h1 className="cf-title">{title}</h1>
          <p>
            {data.unread} unread · {data.overdue} overdue · Sydney time
          </p>
        </div>
        <div className="care-inline">
          {!support && VisitFiles && member.clinicalFiles && (
            <Button
              id="open-files"
              variant="secondary"
              disabled={busy || newItem}
              onClick={() => showFiles(true)}
            >
              Visit files
            </Button>
          )}
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              open('');
              showCentre(true);
            }}
          >
            Action centre
          </Button>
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
            <Button disabled={busy || newItem} onClick={(e) => open('new', e.currentTarget)}>
              <Plus size={17} /> New
            </Button>
          )}
        </div>
      </div>
      {problem && <Alert tone="danger">{problem}</Alert>}
      <div className="care-split" data-detail={!!selected}>
        <aside className="care-stack">
          <input
            ref={searchField}
            type="search"
            disabled={busy}
            maxLength={120}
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
              disabled={busy}
              value={status}
              onChange={(e) => {
                show(e.target.value as Search['status']);
                page([]);
              }}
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
                disabled={busy}
                value={kind ?? ''}
                onChange={(e) => {
                  filter((e.target.value || undefined) as Search['kind']);
                  page([]);
                }}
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
          <div ref={list} className="care-list" aria-busy={board.isPlaceholderData}>
            {items.map((i) => (
              <button
                key={i.id}
                disabled={busy || board.isPlaceholderData}
                type="button"
                aria-current={selected === i.id ? 'true' : undefined}
                onClick={(e) => open(i.id, e.currentTarget)}
              >
                <span className="care-line">
                  <span className="care-caption">
                    {i.unread && <b>Unread · </b>}
                    {drafts[i.id] && <b>Draft · </b>}
                    {labels[i.kind]}
                  </span>
                  <span className={late(i) ? 'care-late' : 'care-caption'}>
                    {late(i) ? 'Overdue' : i.tracking ? stage(i.tracking, patient) : i.state}
                  </span>
                </span>
                <strong>{i.title}</strong>
                <small>
                  {patient ? i.doctor : i.patient} · {stamp(i.updated)}
                </small>
              </button>
            ))}
          </div>
          {(pages.length > 0 || data.next) && (
            <div className="care-line">
              <Button
                variant="secondary"
                disabled={busy || board.isPlaceholderData || pages.length === 0}
                onClick={() => {
                  focus.current = 'page';
                  page(pages.slice(0, -1));
                }}
              >
                Previous
              </Button>
              <small role="status">
                Page {pages.length + 1} · {data.total} items
              </small>
              <Button
                variant="secondary"
                disabled={busy || board.isPlaceholderData || !data.next}
                onClick={() => {
                  if (!data.next) return;
                  focus.current = 'page';
                  page([...pages, data.next]);
                }}
              >
                Next
              </Button>
            </div>
          )}
          {!items.length && (
            <p>
              {!visits.length && !support && !query && !kind && pages.length === 0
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
                      onClick={(e) => open('new', e.currentTarget, m.id)}
                    >
                      Request renewal
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </aside>
        <article className="care-detail" ref={heading}>
          {selected && (
            <div>
              <Button variant="ghost" disabled={busy} onClick={() => open('')}>
                <ArrowLeft size={16} /> {centre ? 'Back to actions' : 'Inbox'}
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
              moreVisits={(visitAfter) =>
                fetchBoard({ limit: 1, visitAfter }, AbortSignal.timeout(10000))
              }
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
                  {labels[item.kind]} ·{' '}
                  {item.tracking ? stage(item.tracking, patient) : item.state}
                  {item.covered ? ' · Temporary cover' : ''}
                </span>
                <h2>{item.title}</h2>
                <p>
                  {visits.find((v) => v.id === item.visit)?.name ??
                    (patient ? item.doctor : item.patient)}
                </p>
                {item.due && item.tracking !== 'closed' && (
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
                  {entries.hasNextPage && (
                    <div>
                      <Button
                        variant="secondary"
                        disabled={busy || entries.isFetching || board.isPlaceholderData}
                        onClick={() => void entries.fetchNextPage()}
                      >
                        {entries.isFetchingNextPage
                          ? 'Loading earlier entries'
                          : 'Show earlier entries'}
                      </Button>
                    </div>
                  )}
                  {entries.data.map((e) => (
                    <div key={e.revision} className="care-entry">
                      <small>
                        {e.author} · {stamp(e.at)} · {entryLabel(e.action)}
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
                        disabled={busy || board.isPlaceholderData}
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
                    key={item.id}
                    member={member}
                    item={item}
                    board={data}
                    drafts={drafts[item.id] ?? {}}
                    edit={(action, draft) => edit(item.id, action, draft)}
                    busy={busy || board.isPlaceholderData}
                    send={(body) =>
                      void save(
                        () =>
                          api.POST(entriesPath, {
                            params: { header, path: { id: item.id } },
                            body,
                            signal: AbortSignal.timeout(12000),
                          }),
                        item.id,
                        body.action,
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
