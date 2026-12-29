import type { ReactNode } from 'react';
import { Brand, Button, Dialog } from '@careflow/ui';
import { ChevronDown, LogOut, type LucideIcon } from 'lucide-react';
import { clinics, type Session } from './patient/identity';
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
  const role =
    member.role === 'admin'
      ? 'Manager'
      : member.role === 'receptionist'
        ? 'Reception'
        : undefined;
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
        {!checking && (
          <Dialog
            title={title}
            description={clinics[member.clinic]}
            trigger={
              <button
                type="button"
                className="workspace-profile"
                disabled={busy}
                title={member.name + ', ' + title.toLowerCase()}
              >
                <span className="workspace-id">
                  <strong>{member.name}</strong>
                  <span>{role ?? member.handle}</span>
                </span>
                <span className="profile-mark" aria-hidden>
                  {initials}
                </span>
                <span className="sr-only">{title.toLowerCase()}</span>
                <ChevronDown size={15} aria-hidden />
              </button>
            }
          >
            <div className="account-details">
              <strong>{member.name}</strong>
              <div>{member.handle}</div>
              {role && <div>{role}</div>}
            </div>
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
    <a href={href} aria-label={title} aria-current={current ? 'page' : undefined}>
      <Icon size={20} aria-hidden />
      <span>{title}</span>
      <span>{short}</span>
    </a>
  );
}
