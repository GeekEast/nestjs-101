import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Badge, Brand, Button, Card, Skeleton } from '@careflow/ui';
import { CalendarDays, LogOut, ShieldCheck } from 'lucide-react';
import { Hills } from '../design/art';
import { Appointments } from './appointments';
import { Credentials } from './credentials';
import {
  currentPortal,
  clinicFromUrl,
  clinics,
  logout,
  restore,
  selectClinic,
  type Access,
  type Clinic,
} from './identity';
import { ClinicianSchedule } from '../clinician/schedule';
import './portal.css';

export function Portal({ clinician }: { clinician: boolean }) {
  const [access, setAccess] = useState<Access>({ state: 'checking' });
  const [ending, setEnding] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  const check = useCallback(async (notice?: string) => {
    pending.current?.abort();
    const ctrl = new AbortController();
    pending.current = ctrl;
    setAccess({ state: 'checking' });
    setFailed(false);
    try {
      const next = await restore(clinicFromUrl(), ctrl.signal);
      if (!ctrl.signal.aborted)
        setAccess(next.state === 'guest' ? { state: 'guest', notice } : next);
    } catch {
      if (!ctrl.signal.aborted) setAccess({ state: 'unavailable' });
    }
  }, []);

  useEffect(() => {
    void check();
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('careflow-session-' + currentPortal);
      channel.current.onmessage = () => void check('Your session changed in another tab.');
    }
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) void check();
    };
    window.addEventListener('pageshow', onShow);
    return () => {
      pending.current?.abort();
      channel.current?.close();
      window.removeEventListener('pageshow', onShow);
    };
  }, [check]);

  useEffect(() => {
    if (!('session' in access) || ending || failed) return;
    const recheck = () => {
      if (document.visibilityState === 'visible')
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

  function signedIn(clinic: Clinic) {
    selectClinic(clinic);
    channel.current?.postMessage('changed');
    void check('Sign-in could not be confirmed. Check that cookies are enabled.');
  }

  async function signOut() {
    if (ending) return;
    setEnding(true);
    pending.current?.abort();
    try {
      if (!(await logout(clinicFromUrl()))) throw Error('Sign-out not confirmed');
      setFailed(false);
      setAccess({ state: 'guest', notice: 'You have signed out.' });
      channel.current?.postMessage('changed');
    } catch {
      setFailed(true);
    } finally {
      setEnding(false);
    }
  }

  const session = 'session' in access && !failed && !ending ? access.session : undefined;
  const patient = !clinician && session?.role === 'patient' ? session : undefined;
  const practitioner = clinician && session?.role === 'practitioner' ? session : undefined;
  const scheduling = new URLSearchParams(location.search).get('view') === 'appointments';
  const account = useCallback(() => {
    selectClinic(clinicFromUrl());
    void check('Your session has ended. Sign in again.');
  }, [check]);
  const header = (
    <header>
      <div className="row">
        <Brand />
        <span className="badge">{clinician ? 'Clinician workspace' : 'Patient portal'}</span>
        <Badge>Training only</Badge>
        {((scheduling && patient) || practitioner) && (
          <Button
            variant="ghost"
            className="portal-exit"
            aria-label="Sign out"
            onClick={() => void signOut()}
          >
            <LogOut size={16} aria-hidden />
            <span>Sign out</span>
          </Button>
        )}
      </div>
    </header>
  );

  if (practitioner)
    return (
      <div className="portal">
        {header}
        <ClinicianSchedule practitioner={practitioner} recheck={account} />
      </div>
    );
  if (scheduling && patient)
    return (
      <div className="portal">
        {header}
        <Appointments patient={patient} recheck={account} />
      </div>
    );
  return (
    <div className="portal">
      {header}
      <main>
        <div className="welcome">
          <div className="cf-title">
            {clinician
              ? 'Your schedule, in one place'
              : patient
                ? 'Your account'
                : 'Your care, in one place'}
          </div>
          <p>
            {clinician
              ? 'Sign in with your clinic-issued account to manage appointments and availability.'
              : patient
                ? 'You are signed in to your clinic.'
                : 'Use your clinic account to access the CareFlow patient portal.'}
          </p>
          <Hills />
        </div>
        <Card className="identity-card">
          {access.state === 'checking' ? (
            <Skeleton label="Checking your session" />
          ) : access.state === 'unavailable' ? (
            <>
              <h1 className="cf-heading">Clinic unavailable</h1>
              <Alert tone="danger">
                We could not check your session. Make sure the clinic service is running.
              </Alert>
              <Button onClick={() => void check()}>Try again</Button>
            </>
          ) : access.state === 'guest' ? (
            <Credentials clinician={clinician} notice={access.notice} signedIn={signedIn} />
          ) : (
            <>
              {patient ? (
                <>
                  <h1 className="cf-heading">Welcome, {patient.name}</h1>
                  <dl>
                    <dt>Clinic</dt>
                    <dd>{clinics[patient.clinic]}</dd>
                    <dt>Patient username</dt>
                    <dd>{patient.handle}</dd>
                    <dt>Session ends</dt>
                    <dd>
                      {new Date(patient.expiresAt).toLocaleTimeString('en-AU', {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}{' '}
                      local time
                    </dd>
                  </dl>
                  <a
                    className="launch"
                    href={'?clinic=' + patient.clinic + '&view=appointments'}
                  >
                    <CalendarDays size={18} aria-hidden />
                    Book or manage appointments
                  </a>
                </>
              ) : failed ? (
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
                      selectClinic(clinicFromUrl() === 'north' ? 'south' : 'north');
                      void check();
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
            {clinician
              ? 'Training only. Use a test clinician account.'
              : 'Use fictional details and a test password only.'}
          </div>
        </Card>
      </main>
    </div>
  );
}
