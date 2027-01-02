import '../style.css';
import { CalendarDays, UsersRound, History, NotebookText } from 'lucide-react';
import { WorkspaceHeader, WorkspaceLink } from '../workspace-header';
import { ClinicalInbox as Inbox } from '../portal-core/visit-files';
import { Templates } from './templates';
import { ClinicianSchedule } from './schedule';
import { WaitingRoom } from '../room/room';
import { VisitHistory } from '../visits/history';
import { mount, type WorkspaceProps } from '../portal-core/portal';

const clinicianLinks = [
  ['', 'My schedule', 'Schedule', CalendarDays],
  ['waiting', 'Waiting room', 'Waiting', UsersRound],
  ['history', 'Visit history', 'History', History],
  ['templates', 'Note templates', 'Templates', NotebookText],
] as const;

function Clinician({
  member: practitioner,
  view,
  checking,
  recheck: account,
  signOut,
}: WorkspaceProps) {
  const Page =
    view === 'inbox'
      ? Inbox
      : view === 'waiting'
        ? WaitingRoom
        : view === 'history'
          ? VisitHistory
          : view === 'templates'
            ? Templates
            : undefined;
  const root = '/clinician?clinic=' + practitioner.clinic;
  return (
    <div className={Page ? 'portal workspace' : 'portal workspace staff'}>
      <WorkspaceHeader member={practitioner} checking={checking} signOut={signOut}>
        <nav className="workspace-nav" aria-label="Clinician portal">
          {clinicianLinks.map(([id, title, short, Icon]) => (
            <WorkspaceLink
              key={id}
              href={id ? root + '&view=' + id : root}
              current={Page ? view === id : id === ''}
              title={title}
              short={short}
              icon={Icon}
            />
          ))}
        </nav>
      </WorkspaceHeader>
      {Page ? (
        <Page member={practitioner} checking={checking} recheck={account} />
      ) : (
        <ClinicianSchedule practitioner={practitioner} checking={checking} recheck={account} />
      )}
      <footer>
        <span>Clinician workspace</span>
        <span>Training only · Sydney time</span>
      </footer>
    </div>
  );
}
mount('clinician', Clinician);
