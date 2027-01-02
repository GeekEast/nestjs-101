import { WaitlistNotice } from './waitlist';
import { useLocation } from 'react-router';
import { useState, type ReactNode } from 'react';
import { CalendarDays, CalendarPlus, CreditCard, HeartPulse } from 'lucide-react';
import type { Session } from '../portal-core/identity';
import { WorkspaceHeader, WorkspaceLink } from '../workspace-header';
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
  const route = useLocation();
  const [initialPanel, setPanel] = useState<'visits' | 'book'>();
  const panel =
    view === 'visits'
      ? 'visits'
      : view === 'book' || new URLSearchParams(route.search).has('doctorId')
        ? 'book'
        : initialPanel;
  const here = children ? (view === 'history' || view === 'waiting' ? 'visits' : view) : panel;
  const feedOn = !!member.notifications && view !== 'notifications';
  const { feed, refresh, failed } = useFeed(
    { member, checking: checking || !feedOn, recheck },
    1,
    0,
  );
  const root = '/patient?clinic=' + member.clinic + '&view=';
  return (
    <div className="portal workspace patient-workspace">
      <WorkspaceHeader member={member} checking={checking} signOut={signOut}>
        <nav className="workspace-nav" aria-label="Patient portal">
          {links.map(([id, title, short, Icon]) => (
            <WorkspaceLink
              key={id}
              href={root + id}
              title={title}
              short={short}
              icon={Icon}
              current={here === id}
            />
          ))}
        </nav>
        {member.notifications && (
          <NotificationLink
            clinic={member.clinic}
            current={!feedOn}
            n={checking || failed ? undefined : feed?.unread}
          />
        )}
      </WorkspaceHeader>
      {member.waitlist && (
        <WaitlistNotice
          key={member.clinic + member.id}
          member={member}
          checking={checking}
          recheck={recheck}
          booking={!children}
        />
      )}
      {children ?? (
        <Appointments
          key={route.state?.bookingKey ?? route.key}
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
