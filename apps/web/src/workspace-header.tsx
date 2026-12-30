import { Link, useLocation } from 'react-router';
import { useState, useContext, type ReactNode } from 'react';
import { Alert, Brand, Button, Dialog } from '@careflow/ui';
import { Inbox as InboxIcon, LogOut, type LucideIcon } from 'lucide-react';
import { clinics, currentPortal, WorkspaceActions, type Session } from './portal-core/identity';
import './workspace-header.css';

type Props = {
  member: Session;
  checking: boolean;
  busy?: boolean;
  signOut: () => Promise<void>;
  onAccess?: () => void;
  children: ReactNode;
};

export function WorkspaceHeader({
  member,
  checking,
  busy,
  signOut,
  children,
  onAccess,
}: Props) {
  const view = new URLSearchParams(useLocation().search).get('view');
  const [profile, setProfile] = useState(false);
  const switchTo = useContext(WorkspaceActions);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const destinations = member.workplaces?.filter((c) => c !== member.clinic) ?? [];
  const clinician = member.role === 'practitioner';
  const title = clinician
    ? 'Clinician account'
    : member.role === 'patient'
      ? 'Patient account'
      : 'Support account';
  const role = {
    patient: 'Patient',
    practitioner: 'Clinician',
    receptionist: 'Reception',
    admin: 'Manager',
  }[member.role];
  const initials = member.name
    .trim()
    .replace(/^Dr\.?\s+/i, '')
    .replace(/\s+\([^)]*\)$/, '')
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase();
  return (
    <header className="workspace-header">
      <div className="workspace-bar">
        <Brand />
        {destinations.length ? (
          <Dialog
            title={member.role === 'patient' ? 'Switch clinic' : 'Switch workplace'}
            description={
              'Currently at ' +
              clinics[member.clinic] +
              '. Switching closes this workspace and discards unsaved edits.'
            }
            trigger={
              <button
                className="workspace-clinic"
                type="button"
                disabled={checking || busy || pending}
                aria-label={'Switch clinic, currently ' + clinics[member.clinic]}
              >
                {clinics[member.clinic]}
              </button>
            }
          >
            {failed && (
              <Alert tone="danger">Unable to switch. Refresh to check your access.</Alert>
            )}
            {destinations.map((clinic) => (
              <Button
                key={clinic}
                disabled={pending || busy || checking}
                onClick={async () => {
                  setPending(true);
                  setFailed(false);
                  try {
                    await switchTo({ clinic, from: member.id });
                  } catch {
                    setFailed(true);
                  } finally {
                    setPending(false);
                  }
                }}
              >
                Switch to {clinics[clinic]}
              </Button>
            ))}
          </Dialog>
        ) : (
          <span className="workspace-clinic">{clinics[member.clinic]}</span>
        )}
        {children}
        <Link
          className="inbox-link"
          to={'/' + currentPortal + '?clinic=' + member.clinic + '&view=inbox'}
          aria-label="Open inbox"
          aria-current={view === 'inbox' ? 'page' : undefined}
        >
          <InboxIcon size={20} aria-hidden />
        </Link>
        {checking ? (
          <span className="workspace-profile" aria-hidden />
        ) : (
          <Dialog
            open={profile}
            onOpenChange={setProfile}
            title={title}
            description={clinics[member.clinic]}
            trigger={
              <button
                type="button"
                className="workspace-profile"
                disabled={busy}
                aria-label={`Open ${title.toLowerCase()} for ${initials}`}
              >
                <span className="profile-mark" aria-hidden>
                  {initials}
                </span>
              </button>
            }
          >
            <dl className="account-details">
              <dt>Name</dt>
              <dd>{member.name}</dd>
              <dt>Username</dt>
              <dd>{member.handle}</dd>
              <dt>Role</dt>
              <dd>{role}</dd>
            </dl>
            {onAccess && (
              <Link
                className="practice-link"
                onClick={() => setProfile(false)}
                to={'/support?clinic=' + member.clinic + '&view=practice'}
              >
                Practice management
              </Link>
            )}
            {onAccess && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setProfile(false);
                  onAccess();
                }}
              >
                Team access
              </Button>
            )}
            <Button variant="secondary" disabled={busy} onClick={() => void signOut()}>
              <LogOut size={18} aria-hidden /> Sign out
            </Button>
          </Dialog>
        )}
      </div>
    </header>
  );
}

export function WorkspaceLink({
  href,
  current,
  icon: Icon,
  title,
  short,
}: {
  href: string;
  current: boolean;
  icon: LucideIcon;
  title: string;
  short: string;
}) {
  return (
    <Link to={href} aria-label={title} aria-current={current ? 'page' : undefined}>
      <Icon size={20} aria-hidden />
      <span>{title}</span>
      <span>{short}</span>
    </Link>
  );
}
