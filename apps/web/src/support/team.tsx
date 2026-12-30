import { useState } from 'react';
import { Alert, Button, Dialog, SelectField, TextField } from '@careflow/ui';
import { ChevronRight, UserPlus, Check, Minus } from 'lucide-react';
import { clinics } from '../portal-core/identity';
import {
  useRead,
  useDesk,
  updateStaff,
  stamp,
  type Staff,
  type Change,
  type UpdateStaff,
} from './desk';
import './team.css';

const roles = { receptionist: 'Reception', admin: 'Manager', practitioner: 'Clinician' };
const states = {
  active: 'Active',
  suspended: 'Suspended',
  invited: 'Awaiting verification',
  removed: 'Removed',
};
const actions: Record<Change, [string, string]> = {
  suspend: [
    'Suspend access',
    'Ends active sessions at this clinic. Existing bookings stay on the schedule.',
  ],
  restore: ['Restore access', 'They can sign in again with their previous role.'],
  remove: [
    'Remove from clinic',
    'Closes this membership permanently. Past activity and visit records stay intact.',
  ],
  withdraw: ['Withdraw invitation', 'Stops this invitation from being activated.'],
  make_manager: [
    'Make manager',
    'Adds staff management, billing decisions and simulated refunds. This ends existing sessions.',
  ],
  make_reception: [
    'Change to reception',
    'Removes staff management and billing decisions. This ends existing sessions.',
  ],
};
const history: Record<string, string> = {
  invited: 'Invited',
  activated: 'Identity verified',
  suspend: 'Suspended',
  restore: 'Restored',
  remove: 'Removed',
  withdraw: 'Invitation withdrawn',
  make_manager: 'Changed to manager',
  make_reception: 'Changed to reception',
};
const rights = [
  ['Manage bookings', ['receptionist', 'admin']],
  ['Request billing reviews', ['receptionist', 'admin']],
  ['Resolve reviews and simulated refunds', ['admin']],
  ['Manage team access', ['admin']],
  ['Publish personal availability', ['practitioner']],
  ['Consult assigned patients', ['practitioner']],
] as const;
const presets = ['receptionist', 'admin', 'practitioner'] as const;
function RoleGuide() {
  return (
    <div className="team-guide">
      <h2 className="cf-heading">Role permissions</h2>
      <p>
        Roles apply to one clinic. Clinical work also requires an assigned patient. Sharing
        between clinics needs separate patient consent.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Permission</th>
            {presets.map((role) => (
              <th scope="col" key={role}>
                {roles[role]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rights.map(([label, allowed]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              {presets.map((role) => (
                <td key={role}>
                  {(allowed as readonly string[]).includes(role) ? (
                    <Check size={18} aria-label="Allowed" />
                  ) : (
                    <Minus size={14} aria-label="Not included" />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
type Props = { busy: boolean; setBusy: (v: boolean) => void; done: (message: string) => void };
export function TeamAccess({ busy, setBusy, done }: Props) {
  const { member, refresh, recheck, checking } = useDesk();
  const { data, error } = useRead('staff', member.id);
  const [tab, open] = useState('Members');
  const [search, filter] = useState('');
  const [selection, select] = useState('');
  const [failure, report] = useState('');
  const [invitation, invite] = useState('');
  const clinic = clinics[member.clinic];
  const people = data?.members ?? [];
  const filtered = people.filter((p) =>
    (p.name + ' ' + p.handle + ' ' + roles[p.role] + ' ' + states[p.state])
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const current = filtered.find((p) => p.id === selection) ?? filtered[0];
  async function save(change: UpdateStaff) {
    if (busy || checking) return;
    setBusy(true);
    report('');
    done('');
    try {
      const code = await updateStaff(member.clinic, change);
      if (code === 401 || code === 403) {
        recheck();
        return;
      }
      if (code !== 204) {
        report(
          code === 409
            ? 'Access changed or this person has open visits. Review the latest details.'
            : 'Unable to save. Check the name, role and current access.',
        );
        refresh();
        return;
      }
      if ('staff' in change) done('Access updated for ' + change.staff.name + '.');
      else {
        filter('');
        open('Members');
        invite('');
        done(
          'Invitation created for ' +
            change.name +
            '. An identity administrator must verify it before sign-in.',
        );
      }
      refresh();
    } catch {
      report('Could not confirm the change. Refresh the team before trying again.');
      refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="team" aria-label="Team access">
      <div className="lead">
        <div>
          <h1 className="cf-title">Team access</h1>
          <p>{clinic} · Manage staff and invitations</p>
        </div>
        <Dialog
          title="Invite staff"
          description={'Create a pending membership at ' + clinic + '. No email will be sent.'}
          open={!!invitation}
          onOpenChange={(v) => {
            if (!busy) {
              invite(v ? crypto.randomUUID() : '');
              report('');
            }
          }}
          trigger={
            <Button disabled={busy || !data}>
              <UserPlus size={18} />
              Invite staff
            </Button>
          }
        >
          <form
            className="team-form"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void save({
                name: String(f.get('name')).trim(),
                role: f.get('role') as Staff['role'],
                requestId: invitation,
              });
            }}
          >
            <TextField
              label="Staff name"
              name="name"
              autoComplete="off"
              minLength={2}
              maxLength={72}
              required
            />
            <SelectField label="Clinic role" name="role">
              {presets.map((r) => (
                <option value={r} key={r}>
                  {roles[r]}
                </option>
              ))}
            </SelectField>
            <p>
              Access stays off until an identity administrator checks the person and binds their
              verified account.
            </p>
            {failure && <Alert tone="danger">{failure}</Alert>}
            <Button type="submit" disabled={busy}>
              Create invitation
            </Button>
          </form>
        </Dialog>
      </div>
      <div className="tabs">
        {['Members', 'Roles', 'Changes'].map((t) => (
          <button
            type="button"
            key={t}
            disabled={busy}
            aria-pressed={tab === t}
            onClick={() => open(t)}
          >
            {t}
          </button>
        ))}
      </div>
      {failure && !invitation && <Alert tone="danger">{failure}</Alert>}
      {error ? (
        <Alert tone="danger">Unable to load team access. Refresh the workspace.</Alert>
      ) : !data ? (
        <p role="status">Loading team…</p>
      ) : tab === 'Roles' ? (
        <RoleGuide />
      ) : tab === 'Changes' ? (
        <section aria-label="Recent access changes">
          {data.changes.length === 0 ? (
            <p>No access changes recorded.</p>
          ) : (
            data.changes.map((c, i) => (
              <div className="team-event" key={i}>
                <b>
                  {history[c.action.slice(6)]} · {people.find((p) => p.id === c.target)?.name}
                </b>
                <small>
                  {stamp(c.at)} · {c.operator} · {roles[c.role as Staff['role']]}
                </small>
              </div>
            ))
          )}
        </section>
      ) : (
        <div className="split">
          <section>
            <TextField
              label="Find staff"
              type="search"
              value={search}
              onChange={(e) => filter(e.target.value)}
              placeholder="Name, role or status"
            />
            {filtered.length === 0 ? (
              <p>No matching staff.</p>
            ) : (
              filtered.map((person) => (
                <button
                  key={person.id}
                  className="team-row"
                  type="button"
                  aria-pressed={current?.id === person.id}
                  disabled={busy}
                  onClick={() => {
                    select(person.id);
                    if (window.matchMedia('(max-width: 800px)').matches)
                      document.getElementById('staff-detail')?.focus();
                  }}
                >
                  <span>
                    <b>
                      {person.name}
                      {person.id === member.id ? ' (you)' : ''}
                    </b>
                    <small>{roles[person.role]}</small>
                  </span>
                  <span>{states[person.state]}</span>
                  <ChevronRight size={16} />
                </button>
              ))
            )}
          </section>
          <aside id="staff-detail" tabIndex={-1} aria-label="Member permissions">
            {current && (
              <Details
                key={current.id + current.revision}
                person={current}
                self={member.id === current.id}
                busy={busy}
                save={save}
              />
            )}
          </aside>
        </div>
      )}
    </section>
  );
}
function Details({
  person: p,
  self,
  busy,
  save,
}: {
  person: Staff;
  self: boolean;
  busy: boolean;
  save: (input: UpdateStaff) => Promise<void>;
}) {
  const options: Change[] =
    p.state === 'invited'
      ? ['withdraw']
      : p.state === 'suspended'
        ? p.openVisits
          ? ['restore']
          : ['restore', 'remove']
        : p.state === 'active'
          ? [
              ...(p.role === 'practitioner'
                ? []
                : p.role === 'admin'
                  ? ['make_reception' as const]
                  : ['make_manager' as const]),
              'suspend',
            ]
          : [];
  return (
    <div className="team-details">
      <div>
        <h2 className="cf-heading">{p.name}</h2>
        <p>
          {roles[p.role]} · {states[p.state]}
        </p>
      </div>
      {p.state === 'invited' ? (
        <>
          <p>Waiting for an identity administrator. This invitation grants no access.</p>
          <div>
            <b>Invitation ID</b>
            <small>{p.id}</small>
          </div>
        </>
      ) : p.state === 'active' ? (
        <>
          <b>Granted by the {roles[p.role].toLowerCase()} role</b>
          <ul>
            {rights
              .filter(([, allowed]) => (allowed as readonly string[]).includes(p.role))
              .map(([label]) => (
                <li key={label}>{label}</li>
              ))}
          </ul>
          {p.role !== 'practitioner' && <p>No clinical chart access.</p>}
        </>
      ) : (
        <p>No current permissions at this clinic.</p>
      )}
      {p.openVisits > 0 && (
        <Alert tone="warning">
          {p.openVisits} open visits. Arrange cover before removing this clinician.
        </Alert>
      )}
      {self ? (
        <p>Another manager must change your access.</p>
      ) : p.protected ? (
        <p>This test identity is managed separately.</p>
      ) : (
        options.map((action) => {
          const [label, summary] = actions[action];
          return (
            <Dialog
              key={action}
              title={label + '?'}
              description={p.name + ' · ' + roles[p.role]}
              trigger={
                <Button disabled={busy} variant="secondary">
                  {label}
                </Button>
              }
              confirm={label}
              cancel="Cancel"
              destructive={['suspend', 'remove', 'withdraw'].includes(action)}
              onConfirm={() => void save({ action, staff: p })}
            >
              <p>{summary}</p>
            </Dialog>
          );
        })
      )}
    </div>
  );
}
