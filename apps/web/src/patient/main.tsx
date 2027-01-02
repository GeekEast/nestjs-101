import '../style.css';
import { createRoot } from 'react-dom/client';
import { ClinicalInbox as Inbox } from '../portal-core/visit-files';
import { Directory } from './directory';
import { PatientWorkspace } from './workspace';
import { Notifications } from './notifications';
import { Billing } from './billing';
import { FirstVisit } from './service-choices';
import { PatientSetup } from './patient-setup';
import { MedicalRecord } from '../record/record';
import { WaitingRoom } from '../room/room';
import { VisitHistory } from '../visits/history';
import { mount, type WorkspaceProps } from '../portal-core/portal';

function Patient({
  member: patient,
  view,
  checking,
  recheck: account,
  signOut,
}: WorkspaceProps) {
  const Page =
    view === 'inbox'
      ? Inbox
      : view === 'notifications' && patient.notifications
        ? Notifications
        : view === 'waiting'
          ? WaitingRoom
          : view === 'history'
            ? VisitHistory
            : view === 'health'
              ? MedicalRecord
              : view === 'billing'
                ? Billing
                : undefined;
  return (
    <PatientWorkspace
      member={patient}
      view={view}
      checking={checking}
      recheck={account}
      signOut={signOut}
    >
      {Page && <Page member={patient} checking={checking} recheck={account} />}
    </PatientWorkspace>
  );
}
if (location.pathname === '/')
  createRoot(document.getElementById('root')!).render(<Directory />);
else mount('patient', Patient, PatientSetup, FirstVisit);
