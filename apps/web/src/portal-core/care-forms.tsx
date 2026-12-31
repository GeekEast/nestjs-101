import { useState } from 'react';
import type { components } from '@careflow/api-client';
import { Alert, Button } from '@careflow/ui';
import type { Session } from './identity';

type Schema = components['schemas'];
type Board = Schema['CareBoard'];
type New = Schema['NewItem'];
type Change = Schema['CareChange'];
type Item = Schema['CareItem'];
type Kind = Item['kind'];
const reportLimit = 16_000;
export const labels: Record<Kind, string> = {
  message: 'Clinical message',
  reception: 'Reception',
  document: 'Document',
  investigation: 'Investigation',
  referral: 'Referral',
  renewal: 'Renewal',
  task: 'Task',
};
const prompts: Record<Kind, string> = {
  message:
    'The patient and responsible clinician, including accepted cover, can read this conversation. For non-urgent questions only.',
  reception:
    'Reception can read this conversation. Keep it to appointments and billing. Leave out clinical details.',
  document:
    'Share a synthetic plain-text report with the patient and responsible clinician, including accepted cover. You can also paste its contents.',
  task: 'Visible to you and the assigned clinician. The rest of the chart stays private.',
  investigation:
    'Name the test and explain what the patient should do. Results are shared only after review.',
  referral:
    'Include the destination and reason. Save a draft, then record the handover. No external messages are sent.',
  renewal: 'Your clinician will review this request. Approval does not issue a prescription.',
};
const forPatient: Kind[] = ['message', 'reception', 'document', 'renewal'];
const forDoctor: Kind[] = ['message', 'task', 'document', 'investigation', 'referral'];
export const choices = (role: Session['role']) =>
  role === 'patient'
    ? forPatient
    : role === 'practitioner'
      ? forDoctor
      : ['reception' as const];
type Props = { member: Session; board: Board; busy: boolean };
type Action = Change['action'];
export type Draft = { text: string; revision: number | null };
export type Drafts = Partial<Record<Action, Draft>>;
export function Compose({
  member,
  board,
  busy,
  send,
  initial,
  moreVisits,
}: Props & {
  send: (item: New) => void;
  initial?: string;
  moreVisits: (after: string) => Promise<Board>;
}) {
  const [kind, choose] = useState<Kind>(initial ? 'renewal' : 'message');
  const [text, edit] = useState('');
  const [loading, load] = useState(false);
  const [problem, fail] = useState('');
  const [older, setOlder] = useState<Pick<Board, 'visits' | 'nextVisit'>>();
  const nextVisit = older ? older.nextVisit : board.nextVisit;
  const visits = [...board.visits, ...(older?.visits ?? [])];
  const [id] = useState(() => crypto.randomUUID());
  const meds = board.medicines.filter((m) => m.status === 'active');
  const doc = kind === 'document',
    renew = kind === 'renewal';
  const reportBytes = doc ? new TextEncoder().encode(text).byteLength : 0;
  const oversized = reportBytes > reportLimit;
  const dated = kind === 'task' || kind === 'investigation' || kind === 'referral';
  return (
    <form
      className="care-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || loading || oversized) return;
        const data = new FormData(event.currentTarget);
        const value = (key: string) => String(data.get(key) ?? '').trim();
        const drug = meds.find((m) => m.id === value('medicine'));
        if (!text.trim() || (!renew && !value('title')) || (renew && !drug))
          return fail('Complete the required details.');
        send({
          kind,
          id,
          visit: value('visit'),
          title: drug?.name.slice(0, 100) ?? value('title'),
          body: text.trim(),
          ...(dated ? { due: value('due') } : {}),
          ...(kind === 'task' ? { assigned: value('assigned') } : {}),
          ...(drug ? { medicine: drug.id, medicineRevision: drug.revision } : {}),
        });
      }}
    >
      <h2>New {labels[kind].toLowerCase()}</h2>
      <label>
        Type
        <select
          value={kind}
          disabled={busy || loading}
          onChange={(e) => {
            choose(e.target.value as Kind);
            edit('');
            fail('');
          }}
        >
          {choices(member.role).map((k) => (
            <option key={k} value={k}>
              {labels[k]}
            </option>
          ))}
        </select>
      </label>
      <p>{prompts[kind]}</p>
      <label>
        Completed visit
        <select name="visit" required defaultValue="" disabled={busy}>
          <option value="" disabled>
            Choose a visit
          </option>
          {visits.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </label>
      {nextVisit && (
        <Button
          type="button"
          variant="secondary"
          disabled={busy || loading}
          onClick={async () => {
            load(true);
            fail('');
            try {
              const result = await moreVisits(nextVisit);
              setOlder({
                visits: [...(older?.visits ?? []), ...result.visits],
                nextVisit: result.nextVisit,
              });
            } catch {
              fail('Could not load earlier visits. Try again.');
            } finally {
              load(false);
            }
          }}
        >
          Show more visits
        </Button>
      )}
      <fieldset key={kind} className="care-form" disabled={busy || loading}>
        {renew ? (
          <label>
            Current medicine
            <select required name="medicine" defaultValue={initial ?? ''}>
              <option disabled value="">
                {meds.length ? 'Choose a medicine' : 'No confirmed active medicines'}
              </option>
              {meds.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} · {m.detail}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label>
            {kind === 'referral'
              ? 'Referred to'
              : kind === 'investigation'
                ? 'Test name'
                : 'Subject'}
            <input name="title" maxLength={100} required />
          </label>
        )}
        {kind === 'task' && (
          <label>
            Assign to
            <select name="assigned" required defaultValue={member.id}>
              {board.staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {dated && (
          <label>
            Due date
            <input type="date" name="due" min="2000-01-01" required />
          </label>
        )}
        {doc && (
          <label>
            Upload text (.txt, up to 16,000 bytes)
            <input
              type="file"
              accept=".txt,text/plain"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                // The editable report is the source of truth, even after a rejected upload.
                e.target.value = '';
                load(true);
                fail('');
                try {
                  if (file.size > reportLimit || !file.name.toLowerCase().endsWith('.txt'))
                    throw Error();
                  const contents = new TextDecoder('utf-8', { fatal: true }).decode(
                    await file.arrayBuffer(),
                  );
                  if (contents.includes('\0') || !contents.trim()) throw Error();
                  edit(contents);
                } catch {
                  fail(
                    'Choose a non-empty UTF-8 text file up to 16,000 bytes. Your report text is unchanged.',
                  );
                } finally {
                  load(false);
                }
              }}
            />
          </label>
        )}
        <label>
          {doc
            ? 'Report text'
            : kind === 'message' || kind === 'reception'
              ? 'Message'
              : 'Details'}
          <textarea
            required
            rows={doc ? 9 : 5}
            value={text}
            maxLength={doc ? undefined : 4000}
            aria-invalid={oversized || undefined}
            aria-describedby={doc ? 'report-size' : undefined}
            onChange={(e) => {
              edit(e.target.value);
              fail('');
            }}
          />
        </label>
        {doc && (
          <small
            id="report-size"
            className={oversized ? 'care-late' : undefined}
            role={oversized ? 'alert' : undefined}
          >
            {oversized ? 'Shorten the report. ' : ''}
            {reportBytes.toLocaleString('en-AU')} of 16,000 UTF-8 bytes
          </small>
        )}
        {problem && <Alert tone="danger">{problem}</Alert>}
        <div>
          <Button type="submit" disabled={busy || loading || oversized || !text.trim()}>
            {
              {
                referral: 'Save draft',
                document: 'Share document',
                task: 'Assign task',
                renewal: 'Request renewal',
                investigation: 'Request test',
                message: 'Send message',
                reception: 'Send to reception',
              }[kind]
            }
          </Button>
        </div>
      </fieldset>
    </form>
  );
}

const names = {
  reply: 'Reply',
  resolve: 'Resolve',
  reopen: 'Reopen',
  assign: 'Reassign',
  complete: 'Complete task',
  result: 'Record result',
  sent: 'Record handover',
  response: 'Record reply',
  review: 'Share review',
  approve: 'Approve request',
  decline: 'Decline request',
  cancel: 'Cancel request',
  read: 'Mark as read',
  acknowledge: 'Confirm receipt',
  discuss: 'Request a discussion',
  reviewDiscussion: 'Share and request discussion',
  contact: 'Record discussion',
  close: 'Close follow-up',
  chase: 'Record follow-up attempt',
};
function actions(i: Item, member: Session, board: Board): Change['action'][] {
  const { kind: k, state: s } = i;
  const overdue =
    !!i.due &&
    i.due <
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());
  if (i.tracking) {
    const waiting = ['receipt', 'requested_discussion'].includes(i.tracking);
    if (member.role === 'patient') return waiting ? ['acknowledge', 'discuss'] : [];
    if (i.tracking === 'discussion' || (waiting && overdue)) return ['contact'];
    return ['acknowledged', 'contacted'].includes(i.tracking) ? ['close'] : [];
  }
  if (k === 'message' || k === 'reception')
    return s === 'resolved'
      ? ['reopen']
      : member.role === 'patient'
        ? ['reply']
        : ['reply', 'resolve'];
  if (member.role === 'patient') return k === 'renewal' && s === 'requested' ? ['cancel'] : [];
  if (k === 'task' && s === 'assigned')
    return (i.canAssign ?? board.visits.some((v) => v.id === i.visit))
      ? ['complete', 'assign']
      : ['complete'];
  if (s === 'received') return ['review', 'reviewDiscussion'];
  if (s === 'shared') return ['review'];
  if (overdue && s === 'ordered') return ['result', 'chase'];
  if (overdue && s === 'sent') return ['response', 'chase'];
  if (k === 'investigation' && s === 'ordered') return ['result'];
  if (k === 'referral') return s === 'draft' ? ['sent'] : s === 'sent' ? ['response'] : [];
  if (k === 'renewal' && s === 'requested') return ['approve', 'decline'];
  return [];
}
export function Respond({
  member,
  board,
  item,
  busy,
  send,
  drafts,
  edit,
}: Props & {
  item: Item;
  send: (change: Change) => void;
  drafts: Drafts;
  edit: (action: Action, draft?: Draft) => void;
}) {
  const options = actions(item, member, board);
  const [chosen, set] = useState(() => options.find((a) => drafts[a]) ?? options[0]);
  const action = options.includes(chosen) ? chosen : options[0];
  const draft = drafts[action];
  const review = draft && draft.revision !== item.revision;
  // After a resolution or decision, preserve text without moving it to a different action.
  const archived = (Object.keys(drafts) as Action[]).filter((a) => !options.includes(a));
  if (!action && !archived.length) return null;
  const write = [
    'reply',
    'result',
    'response',
    'review',
    'approve',
    'decline',
    'complete',
    'discuss',
    'reviewDiscussion',
    'contact',
    'close',
    'chase',
  ].includes(action);
  return (
    <form
      className="care-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!action || busy || review) return;
        const data = new FormData(e.currentTarget);
        const body = String(data.get('body') ?? '').trim();
        if (write && !body) return;
        send({
          revision: item.revision,
          action,
          ...(body ? { body } : {}),
          ...(action === 'assign' ? { assigned: String(data.get('assigned')) } : {}),
        });
      }}
    >
      {archived.map((a) => (
        <div className="care-stack" key={a}>
          <label>
            Unsent draft · {names[a]}
            <textarea readOnly value={drafts[a]?.text} rows={3} />
          </label>
          <p>This action is no longer available. You can copy or discard your draft.</p>
          <div>
            <Button variant="secondary" type="button" disabled={busy} onClick={() => edit(a)}>
              Discard draft
            </Button>
          </div>
        </div>
      ))}
      {options.length > 1 && (
        <label>
          Next step
          <select
            value={action}
            disabled={busy}
            onChange={(e) => set(e.target.value as Action)}
          >
            {options.map((op) => (
              <option key={op} value={op}>
                {names[op]}
              </option>
            ))}
          </select>
        </label>
      )}
      {action === 'assign' && (
        <label>
          Assign to
          <select required disabled={busy} name="assigned">
            {board.staff
              .filter((m) => m.id !== item.assigned)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {action === 'sent' && (
        <p>
          Confirm the simulated handover. The patient will see this referral. No message will be
          sent externally.
        </p>
      )}
      {action === 'acknowledge' && (
        <p>
          This confirms you received the review.{' '}
          {item.tracking === 'requested_discussion'
            ? 'Your clinician still needs to discuss it with you.'
            : 'Choose “Request a discussion” above if you have questions.'}
        </p>
      )}
      {action === 'contact' && (
        <p>Only record a discussion that has taken place. The patient can read this note.</p>
      )}
      {action === 'close' && (
        <p>
          Summarise the outcome for the patient. This ends tracking and any temporary cover.
        </p>
      )}
      {action === 'chase' && (
        <p>
          The patient will see this update. The next check is tomorrow. No message is sent
          outside CareFlow.
        </p>
      )}
      {(action === 'review' || action === 'reviewDiscussion') && (
        <p>The patient will see your review and any recorded result or reply.</p>
      )}
      {action && item.kind === 'renewal' && (
        <p>Training only. This decision does not issue a prescription.</p>
      )}
      {write && (
        <label>
          {action === 'reply'
            ? 'Your reply'
            : action === 'discuss'
              ? 'Question for your clinician'
              : action === 'chase'
                ? 'Follow-up details'
                : action === 'contact'
                  ? 'Discussion notes'
                  : action === 'close'
                    ? 'Final outcome'
                    : action === 'review' || action === 'reviewDiscussion'
                      ? 'Review for patient'
                      : action === 'result' || action === 'response'
                        ? 'Report for review'
                        : 'Decision notes'}
          <textarea
            name="body"
            required
            disabled={busy}
            maxLength={4000}
            rows={3}
            value={draft?.text ?? ''}
            onChange={(e) => {
              const text = e.target.value;
              edit(
                action,
                text || review
                  ? { text, revision: draft ? draft.revision : item.revision }
                  : undefined,
              );
            }}
          />
        </label>
      )}
      {review && (
        <>
          <Alert tone="warning">
            Check the latest entries before sending. Your draft may already be there.
          </Alert>
          <div className="care-line">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => edit(action, { ...draft, revision: item.revision })}
            >
              I checked the latest entries
            </Button>
            <Button variant="ghost" type="button" disabled={busy} onClick={() => edit(action)}>
              Discard draft
            </Button>
          </div>
        </>
      )}
      {action && (
        <div>
          <Button type="submit" disabled={busy || !!review || (write && !draft?.text.trim())}>
            {names[action]}
          </Button>
        </div>
      )}
    </form>
  );
}
