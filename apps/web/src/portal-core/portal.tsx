import { createBrowserRouter, RouterProvider, useLocation, useNavigate } from 'react-router';
import { createRoot } from 'react-dom/client';
import { SessionProvider } from '../session-provider';
import { type ComponentType, useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, Brand, Button, Card, Skeleton } from '@careflow/ui';
import { LogOut, ShieldCheck } from 'lucide-react';
import { Hills } from '../design/art';
import { Credentials } from './credentials';
import {
  currentPortal,
  WorkspaceActions,
  selectWorkspace,
  type Profile,
  logout,
  restore,
  clinicPath,
  type Access,
  type Clinic,
  type Session,
} from './identity';
import './portal.css';

export type WorkspaceProps = {
  member: Session;
  view: string | null;
  checking: boolean;
  recheck: () => void;
  signOut: () => Promise<void>;
};
type Setup = ComponentType<{
  flow: string;
  clinic: Clinic;
  signedIn: (clinic?: Clinic) => void;
  restart: () => void;
}>;
type PortalProps = {
  Workspace: ComponentType<WorkspaceProps>;
  PatientSetup?: Setup;
  FirstVisit?: ComponentType<{
    profile: Profile;
    signOut: () => Promise<void>;
    recheck: () => void;
  }>;
};
export function mount(
  role: typeof currentPortal,
  Workspace: PortalProps['Workspace'],
  PatientSetup?: Setup,
  FirstVisit?: PortalProps['FirstVisit'],
) {
  const path = '/' + role;
  if (location.pathname.replace(/\/$/, '') !== path || currentPortal !== role)
    throw Error('Unexpected portal route');
  document.title =
    'CareFlow · ' +
    (role === 'clinician'
      ? 'Clinician workspace'
      : role === 'support'
        ? 'Support portal'
        : 'Patient portal');
  createRoot(document.getElementById('root')!).render(
    <RouterProvider
      // Commit the selected tab and its heading in the click update. Each
      // section can wait for its own data without keeping the old page visible.
      useTransitions={false}
      router={createBrowserRouter([
        {
          path,
          element: (
            <Portal Workspace={Workspace} PatientSetup={PatientSetup} FirstVisit={FirstVisit} />
          ),
        },
      ])}
    />,
  );
}
const clinician = currentPortal === 'clinician';
const support = currentPortal === 'support';
function Portal(props: PortalProps) {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const clinic = params.get('clinic') === 'south' ? 'south' : 'north';
  return <ClinicPortal key={clinic} {...props} clinic={clinic} view={params.get('view')} />;
}

function ClinicPortal({
  Workspace,
  PatientSetup,
  FirstVisit,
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
        if (ctrl.signal.aborted) return;
        if ('session' in next && next.session.clinic !== clinic) {
          void navigate(clinicPath(next.session.clinic), { replace: true });
          return;
        }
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
    [clinic, navigate],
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
    const active =
      'session' in access
        ? access.session
        : access.state === 'first'
          ? access.profile
          : undefined;
    if (!active || ending || failed) return;
    const recheck = () => {
      if (document.visibilityState === 'visible' && !pending.current)
        void check('Your session has ended. Sign in again.');
    };
    const ms = Date.parse(active.expiresAt) - Date.now();
    const timer = setTimeout(
      () => void check('Your session has ended. Sign in again.'),
      Math.max(0, ms),
    );
    document.addEventListener('visibilitychange', recheck);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [access, check, ending, failed]);

  function signedIn(selected?: Clinic, optionId?: string) {
    const path = selected
      ? optionId
        ? location.pathname +
          '?clinic=' +
          selected +
          '&view=book&optionId=' +
          encodeURIComponent(optionId)
        : clinicPath(selected)
      : location.pathname;
    void navigate(path, { replace: true });
    channel.current?.postMessage('changed');
    if (clinic === (selected ?? 'north'))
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

  // A different actor, role or clinic must never inherit in-memory drafts.
  const actor = session && JSON.stringify([session.clinic, session.role, session.id]);
  const account = useCallback(() => {
    void check('Your session has ended. Sign in again.');
  }, [check]);

  if (access.state === 'checking')
    return (
      <main className="session-opening">
        <Brand />
        <Skeleton label="Checking your session" />
      </main>
    );

  const switchTo: React.ContextType<typeof WorkspaceActions> = async (choice) => {
    const status = await selectWorkspace(choice);
    if (status !== 204) {
      if (status === 401 || status === 403) account();
      throw Error('Could not confirm the change');
    }
    signedIn(choice.clinic, choice.optionId);
  };

  if (access.state === 'first' && FirstVisit && !failed && !ending)
    return (
      <WorkspaceActions.Provider value={switchTo}>
        <FirstVisit profile={access.profile} recheck={account} signOut={signOut} />
      </WorkspaceActions.Provider>
    );

  if (session && access.state === (clinician ? 'practitioner' : currentPortal)) {
    return (
      <WorkspaceActions.Provider value={switchTo}>
        <SessionProvider key={actor} checking={checking} recheck={account}>
          <Workspace
            member={session}
            view={view}
            checking={checking}
            recheck={account}
            signOut={signOut}
          />
        </SessionProvider>
      </WorkspaceActions.Provider>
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
                : 'Book a visit, review your history and manage your care.'}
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
          ) : access.state === 'guest' &&
            access.oidc &&
            access.signup &&
            setup &&
            PatientSetup ? (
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
