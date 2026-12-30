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
    'Only the patient and treating clinician can read this conversation. For non-urgent questions only.',
  reception:
    'Reception can read this conversation. Keep it to appointments and billing. Leave out clinical details.',
  document:
    'Share a synthetic plain-text report with the patient and treating clinician. You can also paste its contents.',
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
export function Compose({
  member,
  board,
  busy,
  send,
  initial,
}: Props & { send: (item: New) => void; initial?: string }) {
  const [kind, choose] = useState<Kind>(initial ? 'renewal' : 'message');
  const [text, edit] = useState('');
  const [loading, load] = useState(false);
  const [problem, fail] = useState('');
  const [id] = useState(() => crypto.randomUUID());
  const meds = board.medicines.filter((m) => m.status === 'active');
  const doc = kind === 'document',
    renew = kind === 'renewal';
  const dated = kind === 'task' || kind === 'investigation' || kind === 'referral';
  return (
    <form
      className="care-form"
      onSubmit={(event) => {
        event.preventDefault();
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
        <select name="visit" required defaultValue="">
          <option value="" disabled>
            Choose a visit
          </option>
          {board.visits.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </label>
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
            Upload text (.txt, up to 16 KB)
            <input
              type="file"
              accept=".txt,text/plain"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                load(true);
                fail('');
                edit('');
                try {
                  if (file.size > 16000 || !file.name.toLowerCase().endsWith('.txt'))
                    throw Error();
                  const contents = new TextDecoder('utf-8', { fatal: true }).decode(
                    await file.arrayBuffer(),
                  );
                  if (contents.includes('\0') || !contents.trim()) throw Error();
                  edit(contents);
                } catch {
                  fail('Choose a non-empty UTF-8 text file up to 16 KB.');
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
            maxLength={doc ? 16000 : 4000}
            onChange={(e) => {
              edit(e.target.value);
              fail('');
            }}
          />
        </label>
        {problem && <Alert tone="danger">{problem}</Alert>}
        <div>
          <Button type="submit" disabled={busy || loading || !text.trim()}>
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
};
function actions(i: Item, member: Session, board: Board): Change['action'][] {
  const { kind: k, state: s } = i;
  if (k === 'message' || k === 'reception')
    return s === 'resolved'
      ? ['reopen']
      : member.role === 'patient'
        ? ['reply']
        : ['reply', 'resolve'];
  if (member.role === 'patient') return k === 'renewal' && s === 'requested' ? ['cancel'] : [];
  if (k === 'task' && s === 'assigned')
    return board.visits.some((v) => v.id === i.visit) ? ['complete', 'assign'] : ['complete'];
  if (s === 'received' || s === 'shared') return ['review'];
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
}: Props & { item: Item; send: (change: Change) => void }) {
  const options = actions(item, member, board);
  const [action, set] = useState(options[0]);
  if (!action) return null;
  const write = [
    'reply',
    'result',
    'response',
    'review',
    'approve',
    'decline',
    'complete',
  ].includes(action);
  return (
    <form
      className="care-form"
      onSubmit={(e) => {
        e.preventDefault();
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
      {options.length > 1 && (
        <label>
          Next step
          <select value={action} onChange={(e) => set(e.target.value as Change['action'])}>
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
          <select required name="assigned">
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
      {action === 'review' && (
        <p>The patient will see your review and any recorded result or reply.</p>
      )}
      {item.kind === 'renewal' && (
        <p>Training only. This decision does not issue a prescription.</p>
      )}
      {write && (
        <label>
          {action === 'reply'
            ? 'Your reply'
            : action === 'review'
              ? 'Review for patient'
              : action === 'result' || action === 'response'
                ? 'Report for review'
                : 'Decision notes'}
          <textarea key={action} name="body" required maxLength={4000} rows={3} />
        </label>
      )}
      <div>
        <Button type="submit" disabled={busy}>
          {names[action]}
        </Button>
      </div>
    </form>
  );
}
