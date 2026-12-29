import { useLocation, useNavigate } from 'react-router';
import { SessionProvider } from '../session-provider';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, Brand, Button, Card, Skeleton } from '@careflow/ui';
import { WorkspaceHeader, WorkspaceLink } from '../workspace-header';
import {
  CalendarDays,
  UsersRound,
  History,
  NotebookText,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { Hills } from '../design/art';
import { PatientWorkspace } from './workspace';
import { Notifications } from './notifications';
import { Billing } from './billing';
import { PatientSetup } from './patient-setup';
import { Credentials } from './credentials';
import {
  currentPortal,
  logout,
  restore,
  clinicPath,
  type Access,
  type Clinic,
} from './identity';
import { Templates } from '../clinician/templates';
import { ClinicianSchedule } from '../clinician/schedule';
import { WaitingRoom } from '../room/room';
import { VisitHistory } from '../visits/history';
import { MedicalRecord } from '../record/record';
import './portal.css';

const Support = lazy(() => import('../support/workspace'));
const clinicianLinks = [
  ['', 'My schedule', 'Schedule', CalendarDays],
  ['waiting', 'Waiting room', 'Waiting', UsersRound],
  ['history', 'Visit history', 'History', History],
  ['templates', 'Note templates', 'Templates', NotebookText],
] as const;

type PortalProps = { clinician: boolean; support: boolean };

export function Portal(props: PortalProps) {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const clinic = params.get('clinic') === 'south' ? 'south' : 'north';
  return <ClinicPortal key={clinic} {...props} clinic={clinic} view={params.get('view')} />;
}

function ClinicPortal({
  clinician,
  support,
  clinic,
  view,
}: PortalProps & { clinic: Clinic; view: string | null }) {
  const navigate = useNavigate();
  const setup = new URLSearchParams(useLocation().search).get('setup');
  const [access, setAccess] = useState<Access>({ state: 'checking' });
  const [checking, setChecking] = useState(false);
  const [ending, setEnding] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  const check = useCallback(
    async (notice?: string) => {
      pending.current?.abort();
      const ctrl = new AbortController();
      pending.current = ctrl;
      setChecking(true);
      setAccess((prior) => ('session' in prior ? prior : { state: 'checking' }));
      setFailed(false);
      try {
        const next = await restore(clinic, ctrl.signal);
        if (!ctrl.signal.aborted)
          setAccess(next.state === 'guest' ? { ...next, notice } : next);
      } catch {
        if (!ctrl.signal.aborted) setAccess({ state: 'unavailable' });
      } finally {
        if (pending.current === ctrl) {
          pending.current = null;
          setChecking(false);
        }
      }
    },
    [clinic],
  );

  useEffect(() => {
    void check();
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('careflow-session-' + currentPortal);
      channel.current.onmessage = () => void check('Your session changed in another tab.');
    }
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted && !pending.current) void check();
    };
    window.addEventListener('pageshow', onShow);
    return () => {
      pending.current?.abort();
      pending.current = null;
      channel.current?.close();
      window.removeEventListener('pageshow', onShow);
    };
  }, [check]);

  useEffect(() => {
    if (!('session' in access) || ending || failed) return;
    const recheck = () => {
      if (document.visibilityState === 'visible' && !pending.current)
        void check('Your session has ended. Sign in again.');
    };
    const ms = Date.parse(access.session.expiresAt) - Date.now();
    const timer = setTimeout(
      () => {
        if (ms > 0) void check('Your session has ended. Sign in again.');
        else
          setAccess({
            state: 'guest',
            notice: 'Your session has ended. Check your clock and sign in again.',
          });
      },
      Math.max(0, ms),
    );
    document.addEventListener('visibilitychange', recheck);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [access, check, ending, failed]);

  function signedIn(selected: Clinic) {
    void navigate(clinicPath(selected), { replace: true });
    channel.current?.postMessage('changed');
    if (clinic === selected)
      void check('Sign-in could not be confirmed. Check that cookies are enabled.');
  }

  async function signOut() {
    if (ending) return;
    setEnding(true);
    setChecking(false);
    pending.current?.abort();
    try {
      if (!(await logout(clinic))) throw Error('Sign-out not confirmed');
      setFailed(false);
      setAccess({ state: 'guest', notice: 'You have signed out.' });
      void check('You have signed out.');
      channel.current?.postMessage('changed');
    } catch {
      setFailed(true);
    } finally {
      setEnding(false);
    }
  }

  const session = 'session' in access && !failed && !ending ? access.session : undefined;
  const patient = !clinician && !support && session?.role === 'patient' ? session : undefined;
  const practitioner = clinician && session?.role === 'practitioner' ? session : undefined;
  // A different actor, role or clinic must never inherit in-memory drafts.
  const actor = session && JSON.stringify([session.clinic, session.role, session.id]);
  const account = useCallback(() => {
    void check('Your session has ended. Sign in again.');
  }, [check]);
  function workspace(content: React.ReactNode) {
    return (
      <SessionProvider key={actor} checking={checking} recheck={account}>
        {content}
      </SessionProvider>
    );
  }
  if (access.state === 'checking')
    return (
      <main className="session-opening">
        <Brand />
        <Skeleton label="Checking your session" />
      </main>
    );
  if (support && session && access.state === 'support')
    return workspace(
      <Suspense fallback={<Skeleton label="Opening support portal" />}>
        <Support member={session} checking={checking} recheck={account} signOut={signOut} />
      </Suspense>,
    );

  const footer = (
    <footer>
      <span>
        {support ? 'Support portal' : clinician ? 'Clinician workspace' : 'Patient portal'}
      </span>
      <span>Training only · Sydney time</span>
    </footer>
  );

  const Page =
    view === 'notifications' && patient?.notifications
      ? Notifications
      : view === 'waiting'
        ? WaitingRoom
        : view === 'history'
          ? VisitHistory
          : view === 'health' && patient
            ? MedicalRecord
            : view === 'templates' && practitioner
              ? Templates
              : view === 'billing' && patient
                ? Billing
                : undefined;
  if (patient) {
    return workspace(
      <PatientWorkspace
        member={patient}
        view={view}
        checking={checking}
        recheck={account}
        signOut={signOut}
      >
        {Page && <Page member={patient} checking={checking} recheck={account} />}
      </PatientWorkspace>,
    );
  }
  if (practitioner) {
    const root = '/clinician?clinic=' + practitioner.clinic;
    return workspace(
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
          <ClinicianSchedule
            practitioner={practitioner}
            checking={checking}
            recheck={account}
          />
        )}
        {footer}
      </div>,
    );
  }
  return (
    <div className="portal">
      <header>
        <div className="row">
          <Brand />
          <span className="badge">
            {support ? 'Support portal' : clinician ? 'Clinician workspace' : 'Patient portal'}
          </span>
          <Badge>Training only</Badge>
        </div>
      </header>
      <main>
        <div className="welcome">
          <div className="cf-title">
            {support
              ? 'Your front desk'
              : clinician
                ? 'Your schedule, in one place'
                : 'Your care, in one place'}
          </div>
          <p>
            {support
              ? 'Manage arrivals, bookings and billing for your clinic.'
              : clinician
                ? 'Sign in with your clinic-issued account to manage appointments and availability.'
                : 'Use your clinic account to access the CareFlow patient portal.'}
          </p>
          <Hills />
        </div>
        <Card className="identity-card">
          {access.state === 'unavailable' ? (
            <>
              <h1 className="cf-heading">Clinic unavailable</h1>
              <Alert tone="danger">
                We could not check your session. Make sure the clinic service is running.
              </Alert>
              <Button onClick={() => void check()}>Try again</Button>
            </>
          ) : access.state === 'guest' && access.oidc && access.signup && setup ? (
            <PatientSetup
              key={setup}
              flow={setup}
              clinic={clinic}
              signedIn={signedIn}
              restart={() => void navigate(clinicPath(clinic), { replace: true })}
            />
          ) : access.state === 'guest' ? (
            <Credentials
              google={access.google}
              signup={access.signup}
              oidc={access.oidc}
              support={support}
              clinician={clinician}
              notice={access.notice}
              signedIn={signedIn}
            />
          ) : (
            <>
              {failed ? (
                <Alert tone="danger">
                  Sign-out could not be confirmed. Try again before leaving this device.
                </Alert>
              ) : ending ? (
                <Skeleton label="Signing out" />
              ) : access.state === 'mismatch' ? (
                <>
                  <h1 className="cf-heading">Different clinic</h1>
                  <p>Your session belongs to a different clinic. Switch clinics or sign out.</p>
                  <Button
                    onClick={() => {
                      void navigate(clinicPath(clinic === 'north' ? 'south' : 'north'), {
                        replace: true,
                      });
                    }}
                  >
                    Switch clinic
                  </Button>
                </>
              ) : (
                <Alert tone="warning">
                  {clinician
                    ? 'Sign out and use a clinician account to manage availability.'
                    : 'This is a staff session. Sign out to use a patient account.'}
                </Alert>
              )}
              <Button variant="secondary" disabled={ending} onClick={() => void signOut()}>
                <LogOut size={18} aria-hidden />
                Sign out
              </Button>
            </>
          )}
          <div className="privacy-note">
            <ShieldCheck aria-hidden size={18} />
            {support
              ? 'Training only. Use a clinic-issued support account.'
              : clinician
                ? 'Training only. Use a test clinician account.'
                : 'Use fictional details and a test password only.'}
          </div>
        </Card>
      </main>
    </div>
  );
}
