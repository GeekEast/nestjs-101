import { Link } from 'react-router';
import type { ReactNode } from 'react';
import { Brand, Button, Dialog } from '@careflow/ui';
import { LogOut, type LucideIcon } from 'lucide-react';
import { clinics, type Session } from './portal-core/identity';
import './workspace-header.css';

type Props = {
  member: Session;
  checking: boolean;
  busy?: boolean;
  signOut: () => Promise<void>;
  children: ReactNode;
};

export function WorkspaceHeader({ member, checking, busy, signOut, children }: Props) {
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
        <span className="workspace-clinic">{clinics[member.clinic]}</span>
        {children}
        {checking ? (
          <span className="workspace-profile" aria-hidden />
        ) : (
          <Dialog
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
