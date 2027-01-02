import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Download, FileText, RefreshCw, Upload } from 'lucide-react';
import { Alert, Button, Dialog, Skeleton } from '@careflow/ui';
import { createApiClient, type components } from '@careflow/api-client';
import { currentPortal } from './identity';
import { Inbox, type FileProps } from './inbox';
import './visit-files.css';

type FileView = components['schemas']['FileView'];
type Board = components['schemas']['CareBoard'];
type Action = components['schemas']['FileDecisionInput']['action'];
export function ClinicalInbox(props: React.ComponentProps<typeof Inbox>) {
  return <Inbox {...props} VisitFiles={VisitFiles} />;
}
const api = createApiClient(currentPortal);
const states = {
  quarantined: 'Checking file',
  review: 'Awaiting review',
  shared: 'Shared',
  withdrawn: 'Withdrawn',
  rejected: 'Not accepted',
  expired: 'Expired',
};
const time = (s: string) =>
  new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Sydney',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(s));
const details = (item: FileView, doctor: boolean) => {
  switch (item.state) {
    case 'quarantined':
      return 'Downloads are locked until the file passes the safety checks.';
    case 'review':
      return doctor
        ? 'Download and review the document before sharing it with the patient.'
        : 'Your clinician will review this file before it is available to download.';
    case 'shared':
      return 'Available to the patient and the clinician from this visit.';
    case 'rejected':
      return 'The file did not pass the checks or clinical review. Its contents have been removed.';
    case 'withdrawn':
      return 'The online copy was removed. Previous downloads cannot be recalled.';
    case 'expired':
      return 'The retention period has ended. This file is no longer available.';
  }
};
const decisions = {
  share: [
    'Share with patient',
    'Share this file?',
    'Confirm you have checked the contents and the patient. The file will be available for seven days.',
  ],
  reject: [
    'Reject file',
    'Reject this file?',
    'The online copy will be removed and cannot be recovered.',
  ],
  withdraw: [
    'Withdraw',
    'Withdraw this file?',
    'This removes the online copy immediately. Copies already downloaded cannot be recalled.',
  ],
} as const;
export function VisitFiles({ member, board, more, recheck, back }: FileProps) {
  const header = { 'x-clinic': member.clinic };
  const doctor = member.role === 'practitioner';
  const [offset, page] = useState(0),
    [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [notice, tell] = useState('');
  const [older, extend] = useState<{ visits: Board['visits']; next?: string }>();
  const [visit, pick] = useState(''),
    [selected, choose] = useState<File>();
  const visits = older?.visits ?? board.visits,
    next = older ? older.next : board.nextVisit;
  const [expanded, expand] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    heading.current?.focus();
    return () => active.current?.abort();
  }, []);
  const list = useQuery({
    queryKey: ['visit-files', currentPortal, member.clinic, member.id, offset],
    gcTime: 0,
    retry: false,
    refetchInterval: 5000,
    queryFn: async ({ signal }) => {
      const result = await api.GET('/clinical-files', {
        params: { header, query: { offset } },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      if ([401, 403].includes(result.response.status)) recheck();
      if (!result.data) throw Error();
      return result.data;
    },
  });
  async function run(task: (signal: AbortSignal) => Promise<string>) {
    if (active.current) return;
    const ctrl = new AbortController();
    active.current = ctrl;
    lock(true);
    fail('');
    tell('');
    try {
      const msg = await task(AbortSignal.any([ctrl.signal, AbortSignal.timeout(18000)]));
      if (!ctrl.signal.aborted) tell(msg);
    } catch {
      if (!ctrl.signal.aborted)
        fail('Could not confirm the change. Check the latest file status before trying again.');
    } finally {
      if (!ctrl.signal.aborted) {
        active.current = null;
        lock(false);
        void list.refetch();
      }
    }
  }
  function problem(status: number) {
    if ([401, 403].includes(status)) recheck();
    fail(
      status === 409
        ? 'This request could not be applied. Check the latest status and the ten-file daily limit for this visit.'
        : status === 400 || status === 413
          ? 'Choose a matching PDF, PNG or JPEG up to 768 KB.'
          : 'Could not complete the request. Check your access and try again.',
    );
    return '';
  }
  const upload = () =>
    run(async (signal) => {
      if (!selected || !visit) return '';
      const form = new FormData();
      form.append('file', selected);
      const { response } = await api.POST('/clinical-files/{visit}/{id}', {
        params: { header, path: { visit, id: crypto.randomUUID() } },
        body: { file: selected.name },
        bodySerializer: () => form,
        signal,
      });
      if (!response.ok) return problem(response.status);
      if (input.current) input.current.value = '';
      choose(undefined);
      expand(false);
      page(0);
      return 'File received. Safety checks are in progress.';
    });
  const download = (item: FileView) =>
    run(async (signal) => {
      const { data, response } = await api.GET('/clinical-files/{id}', {
        params: { header, path: { id: item.id } },
        parseAs: 'blob',
        signal,
      });
      if (!response.ok || !data) return problem(response.status);
      if (signal.aborted) return '';
      const link = document.createElement('a');
      const url = URL.createObjectURL(data);
      link.href = url;
      link.download = 'report.' + item.format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return 'Download requested. Keep local copies private.';
    });
  const decide = (item: FileView, action: Action) =>
    run(async (signal) => {
      const { response } = await api.POST('/clinical-files/{id}', {
        params: { header, path: { id: item.id } },
        body: { action, revision: item.revision },
        signal,
      });
      if (!response.ok) return problem(response.status);
      return {
        share: 'File shared with the patient.',
        reject: 'File rejected and removed.',
        withdraw: 'Online copy withdrawn.',
      }[action];
    });
  const invalid =
    selected &&
    (!selected.size ||
      selected.size > 768 * 1024 ||
      !/[.](pdf|png|jpe?g)$/i.test(selected.name));
  return (
    <section className="care-inbox visit-files" aria-label="Visit files">
      <div className="care-line">
        <Button variant="ghost" disabled={busy} onClick={back}>
          <ArrowLeft size={17} /> Inbox
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void list.refetch()}>
          <RefreshCw size={16} /> Refresh files
        </Button>
      </div>
      <div>
        <h1 className="cf-title" ref={heading} tabIndex={-1}>
          Visit files
        </h1>
        <p>
          Only the patient and clinician from the completed visit can access these files. Sydney
          time.
        </p>
      </div>
      <div className="file-layout">
        <div
          className="file-composer"
          data-fold={!!list.data?.length && !selected && !expanded}
        >
          {!!list.data?.length && (
            <Button
              variant="secondary"
              type="button"
              aria-expanded={expanded || !!selected}
              aria-controls="send-visit-file"
              className="file-toggle"
              disabled={busy || !!selected}
              onClick={() => expand(!expanded)}
            >
              {expanded || selected ? 'Close upload form' : 'Send a file'}
            </Button>
          )}
          <form
            id="send-visit-file"
            className="care-form"
            onSubmit={(e) => {
              e.preventDefault();
              void upload();
            }}
          >
            <h2>Send a file</h2>
            <p>
              Use synthetic documents only. Files are checked before clinical review. A
              clinician must approve sharing.
            </p>
            {visits.length ? (
              <>
                <label>
                  Completed visit
                  <select
                    required
                    value={visit}
                    disabled={busy}
                    onChange={(e) => pick(e.target.value)}
                  >
                    <option disabled value="">
                      Choose a visit
                    </option>
                    {visits.map((v) => (
                      <option value={v.id} key={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>
                {next && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const chunk = await more(next);
                        extend({ visits: [...visits, ...chunk.visits], next: chunk.nextVisit });
                        return '';
                      })
                    }
                  >
                    Load earlier visits
                  </Button>
                )}
                <label>
                  Document
                  <input
                    ref={input}
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    disabled={busy}
                    aria-describedby="file-limits"
                    onChange={(e) => {
                      choose(e.currentTarget.files?.[0]);
                      fail('');
                      tell('');
                    }}
                  />
                </label>
                <p id="file-limits">
                  PDF, PNG or JPEG · 768 KB maximum
                  <br />
                  Up to 10 uploads per visit in 24 hours.
                </p>
                {invalid && (
                  <Alert tone="warning">
                    Choose a non-empty PDF, PNG or JPEG up to 768 KB.
                  </Alert>
                )}
                <Button type="submit" disabled={!visit || !selected || !!invalid || busy}>
                  <Upload size={16} /> Upload for review
                </Button>
              </>
            ) : (
              <p>Complete a visit before sending a file.</p>
            )}
          </form>
        </div>
        <div className="care-stack" aria-label="File history">
          {error && <Alert tone="warning">{error}</Alert>}
          {notice && <p role="status">{notice}</p>}
          {list.isError ? (
            <Alert tone="danger">Files unavailable. Refresh to try again.</Alert>
          ) : !list.data ? (
            <Skeleton label="Loading files" variant="rows" />
          ) : !list.data.length ? (
            <div className="care-empty">
              <FileText size={26} />
              <h2>{offset ? 'No more files' : 'No files yet'}</h2>
              <p>
                {offset
                  ? 'Return to more recent files.'
                  : 'Files linked to your completed visits will appear here.'}
              </p>
            </div>
          ) : (
            list.data.map((item) => {
              const pending = item.state === 'review',
                shared = item.state === 'shared',
                inProgress = pending || shared || item.state === 'quarantined';
              const who = item.counterpart + ' · ' + time(item.startsAt);
              const decision = (action: Action) => {
                const [label, title, description] = decisions[action];
                return (
                  <Dialog
                    title={title}
                    description={description}
                    destructive={action !== 'share'}
                    trigger={
                      <Button
                        disabled={busy || (action === 'share' && !item.opened)}
                        variant={action === 'share' ? 'primary' : 'ghost'}
                      >
                        {label}
                      </Button>
                    }
                    confirm={label}
                    cancel="Go back"
                    onConfirm={() => void decide(item, action)}
                  >
                    <strong>{who}</strong>
                    <p>
                      {item.format.toUpperCase()} · Sent {time(item.submitted)}
                    </p>
                  </Dialog>
                );
              };
              return (
                <article key={item.id} className="care-entry file-row">
                  <div className="care-line file-meta">
                    <strong>
                      {item.format.toUpperCase()} · {Math.ceil(item.bytes / 1024)} KB
                    </strong>
                    <span data-status={item.state}>{states[item.state]}</span>
                  </div>
                  <div>
                    <h2>{item.counterpart}</h2>
                    <p>Visit · {time(item.startsAt)}</p>
                    <p>
                      {item.mine ? 'Sent by you' : 'Received'} · {time(item.submitted)}
                    </p>
                  </div>
                  <p>{details(item, doctor)}</p>
                  {inProgress && (
                    <>
                      <p>
                        {shared ? 'Available until' : pending ? 'Review by' : 'Check by'}{' '}
                        {time(item.expires)}
                      </p>
                      <div className="file-actions">
                        {(shared || (doctor && pending)) && (
                          <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() => void download(item)}
                          >
                            <Download size={16} /> Download
                          </Button>
                        )}
                        {doctor && pending && (
                          <>
                            {decision('share')}
                            {decision('reject')}
                          </>
                        )}
                        {(doctor || item.mine) && decision('withdraw')}
                      </div>
                    </>
                  )}
                </article>
              );
            })
          )}
          {(offset > 0 || list.data?.length === 20) && (
            <div className="care-line">
              <Button
                variant="secondary"
                disabled={busy || !offset}
                onClick={() => page(offset - 20)}
              >
                Newer files
              </Button>
              <Button
                variant="secondary"
                disabled={busy || list.data?.length !== 20}
                onClick={() => page(offset + 20)}
              >
                Older files
              </Button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
