import { useState, type ReactNode } from 'react';
import { Brand, Button, Dialog } from '@careflow/ui';
import {
  CalendarDays,
  CalendarPlus,
  ChevronDown,
  CreditCard,
  HeartPulse,
  LogOut,
} from 'lucide-react';
import { clinics, type Session } from './identity';
import { Appointments } from './appointments';
import { NotificationLink, useFeed } from './notifications';
import './workspace.css';

const links = [
  ['book', 'Book a visit', 'Book', CalendarPlus],
  ['visits', 'My visits', 'Visits', CalendarDays],
  ['health', 'My health', 'My health', HeartPulse],
  ['billing', 'Billing', 'Billing', CreditCard],
] as const;

type Props = {
  member: Session;
  view: string | null;
  checking: boolean;
  recheck: () => void;
  signOut: () => Promise<void>;
  children: ReactNode;
};
export function PatientWorkspace({
  member,
  checking,
  recheck,
  signOut,
  view,
  children,
}: Props) {
  const [panel, setPanel] = useState<'visits' | 'book' | undefined>(() =>
    view === 'visits'
      ? 'visits'
      : view === 'book' || new URLSearchParams(location.search).has('doctorId')
        ? 'book'
        : undefined,
  );
  const here = children ? (view === 'history' || view === 'waiting' ? 'visits' : view) : panel;
  const feedOn = !!member.notifications && view !== 'notifications';
  const { feed, refresh, failed } = useFeed(
    { member, checking: checking || !feedOn, recheck },
    1,
    0,
  );
  const root = '/patient?clinic=' + member.clinic + '&view=';
  const initials = member.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase();
  return (
    <div className="portal workspace patient-workspace">
      <header>
        <div className="patient-bar">
          <Brand />
          <span className="patient-clinic">{clinics[member.clinic]}</span>
          <nav className="patient-links" aria-label="Patient portal">
            {links.map(([id, title, short, Icon]) => (
              <a
                key={id}
                href={root + id}
                aria-label={title}
                aria-current={here === id ? 'page' : undefined}
              >
                <Icon size={20} aria-hidden />
                <span>{title}</span>
                <span>{short}</span>
              </a>
            ))}
          </nav>
          {member.notifications && (
            <NotificationLink
              clinic={member.clinic}
              current={!feedOn}
              n={checking || failed ? undefined : feed?.unread}
            />
          )}
          {!checking && (
            <Dialog
              title="Patient account"
              description={clinics[member.clinic]}
              trigger={
                <button
                  type="button"
                  className="patient-profile"
                  title={member.name + ', patient account'}
                >
                  <span className="patient-id">
                    <strong>{member.name}</strong>
                    <span>{member.handle}</span>
                  </span>
                  <span className="profile-mark">{initials}</span>
                  <span className="sr-only">patient account</span>
                  <ChevronDown size={15} aria-hidden />
                </button>
              }
            >
              <div className="account-details">
                <strong>{member.name}</strong>
                <div>{member.handle}</div>
              </div>
              <Button variant="secondary" onClick={() => void signOut()}>
                <LogOut size={18} aria-hidden /> Sign out
              </Button>
            </Dialog>
          )}
        </div>
      </header>
      {children ?? (
        <Appointments
          patient={member}
          checking={checking}
          recheck={recheck}
          panel={panel}
          setPanel={setPanel}
          reminders={feedOn && !failed ? feed?.preferences.reminders : undefined}
          onUpdate={refresh}
        />
      )}
      <footer>
        <span>Patient portal</span>
        <span>Training only · Sydney time</span>
      </footer>
    </div>
  );
}
