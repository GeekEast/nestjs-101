import { useEffect, useRef, useState } from 'react';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Badge, Button, Dialog, Skeleton } from '@careflow/ui';
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react';
import { currentPortal, clinicFromUrl, type Session } from '../patient/identity';
import { BillingLink } from '../patient/billing';
import { PatientHeading, PatientTools } from '../patient/patient-heading';
import { MedicalRecord } from '../record/record';
import { RoomIntake } from '../visits/intake';
import { HistoryLink, PrescriptionOutcome, SharedText } from '../visits/history';
import { RoomMicrophone } from '../video/room-microphone';
import { VideoVisit } from '../video/video-visit';
import { VisitNotes } from './visit-notes';
import './room.css';
import { ClinicalWorkspace } from './clinical-workspace';

type Entry = components['schemas']['RoomEntry'];
type ReviewAction = 'request' | 'approved' | 'declined';
const scribeActions = {
  askScribe: 'request',
  allowScribe: 'grant',
  declineScribe: 'decline',
  withdrawScribe: 'withdraw',
} as const;
type Action =
  ReviewAction | keyof typeof scribeActions | 'call' | 'leave' | 'start' | 'notes' | 'complete';
type Notice = { tone: 'warning' | 'success'; text: string };
const api = createApiClient(currentPortal);
const zone = 'Australia/Sydney';
const slot = new Intl.DateTimeFormat('en-AU', {
  timeZone: zone,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});
const clock = new Intl.DateTimeFormat('en-AU', {
  timeZone: zone,
  hour: 'numeric',
  minute: '2-digit',
});
export function roomUrl(waiting = true) {
  const url = new URL(location.href);
  if (waiting) url.searchParams.set('view', 'waiting');
  else url.searchParams.delete('view');
  return url.pathname + url.search;
}
export function RoomLink() {
  return (
    <nav className="visit-links" aria-label="Visits">
      <a className="room-link" href={roomUrl()}>
        Waiting room <ArrowRight size={16} aria-hidden />
      </a>
      <HistoryLink />
      {currentPortal === 'patient' && (
        <a className="room-link" href={'/patient?clinic=' + clinicFromUrl() + '&view=health'}>
          My health <ArrowRight size={16} aria-hidden />
        </a>
      )}
      {currentPortal === 'clinician' && (
        <a
          className="room-link"
          href={location.pathname + '?clinic=' + clinicFromUrl() + '&view=templates'}
        >
          Note templates <ArrowRight size={16} aria-hidden />
        </a>
      )}
      {currentPortal === 'patient' && <BillingLink />}
    </nav>
  );
}

function Details({ entry }: { entry: Entry }) {
  return (
    <div className="arrival">
      <strong>
        {entry.name}
        {entry.video && ' - Video'}
        {entry.location && (
          <span className="room-site">
            <Badge>In person</Badge> {entry.location.name}
            <small>{entry.location.address}</small>
          </span>
        )}
      </strong>
      <time dateTime={entry.startsAt}>{slot.format(new Date(entry.startsAt))}</time>
      <span>Checked in at {clock.format(new Date(entry.arrivedAt))}</span>
    </div>
  );
}

function ScribeConsent({
  entry,
  patient,
  disabled,
  failed,
  submit,
}: {
  entry: Entry;
  patient: boolean;
  disabled: boolean;
  failed: boolean;
  submit: (action: keyof typeof scribeActions) => void;
}) {
  const shared = !!entry.roomNotice;
  const state =
    entry.roomConsent ?? entry.providerConsent ?? entry.localConsent ?? entry.scribeConsent;
  const processing = shared || !!(entry.localConsent || entry.providerConsent);
  if (!state)
    return entry.roomMic === 'ended' ? (
      <p>Room microphone session ended. The visit can continue.</p>
    ) : null;
  const messages = {
    unrequested: shared
      ? 'Ask the patient to review the shared microphone request in their waiting room. Manual notes are always available.'
      : 'Ask the patient once during this video visit. You can continue without a response.',
    requested: patient
      ? 'Your clinician is asking to use AI to transcribe this visit and draft notes for their review. Your care is the same either way. You can withdraw during the visit.'
      : 'Waiting for the patient’s choice. You can continue the consultation.',
    granted: patient
      ? shared
        ? 'You can withdraw at any time while the room microphone session is open.'
        : 'You allowed AI notes for this visit only. You can withdraw until the video visit ends.'
      : 'The patient allowed AI notes for this visit only.',
    declined: patient
      ? 'You declined. Your visit continues as usual.'
      : 'The patient declined. Continue with manual notes.',
    withdrawn: patient
      ? 'You withdrew consent. Your visit continues as usual.'
      : 'The patient withdrew consent. Continue with manual notes.',
  };
  const privacy = (
    <>
      {(entry.providerConsent || entry.roomNotice === 'room-oak-astra-v1') &&
      (state === 'unrequested' || state === 'requested' || state === 'granted') ? (
        <>
          <p>
            With your permission, Speechmatics in Australia receives audio from{' '}
            {shared ? 'the room microphone' : 'both microphones'} to transcribe speech and
            distinguish voices. Use fictional details only.
          </p>
          <p>
            When the clinician requests a draft, OpenAI receives the transcript. Processing may
            take place outside Australia. OpenAI may keep safety logs for up to 30 days.
          </p>
          <p>Withdrawal stops further sharing. It cannot recall information already sent.</p>
        </>
      ) : state === 'requested' || state === 'unrequested' ? (
        <p>
          {shared
            ? 'The private server transcribes English locally. It cannot separate voices. A clinician can review excerpts in a SOAP worksheet.'
            : 'With permission, an automated listener joins this video call and transcribes both microphones in English on the private server. Use fictional details only.'}
        </p>
      ) : null}
      {(state === 'requested' || state === 'granted') && (
        <p>
          Only the clinician can view the transcript in CareFlow. CareFlow does not save audio.
          Withdrawal or {shared ? 'ending AI notes' : 'video end'} clears the transcript and
          draft. Reviewed text already added to the chart can remain. The choice is logged.
        </p>
      )}
    </>
  );
  return (
    <div aria-live="polite" aria-atomic="true">
      {!(patient && state === 'unrequested') && (
        <div className="room-review room-consent">
          <h3>
            AI visit notes{' '}
            <Badge>
              {processing
                ? state === 'granted' && !failed
                  ? entry.roomMic === 'ready'
                    ? 'Consent given'
                    : entry.scribeStatus === 'listening'
                      ? shared
                        ? 'Session open'
                        : 'Transcribing'
                      : entry.scribeStatus === 'starting'
                        ? 'Starting'
                        : 'Unavailable'
                  : 'Optional'
                : 'Demo only'}
            </Badge>
          </h3>
          <p>
            {failed
              ? 'Consent status unavailable. Refresh to check the latest choice.'
              : messages[state]}
          </p>
          {processing ? (
            <>
              {shared &&
                (state === 'requested' || state === 'unrequested' || state === 'granted') && (
                  <p>
                    One microphone on the clinician’s device can pick up everyone nearby.{' '}
                    {patient
                      ? 'Your device will not use a microphone or camera.'
                      : 'Check that everyone present agrees before starting.'}{' '}
                    Use fictional details only.
                  </p>
                )}
              {!patient && state === 'granted' ? (
                <details>
                  <summary>Consent and privacy</summary>
                  {privacy}
                </details>
              ) : (
                privacy
              )}
              {state === 'granted' && entry.scribeStatus === 'unavailable' && (
                <p>Transcription is off. Continue with manual notes.</p>
              )}
            </>
          ) : (
            <p>This demo saves the choice only. No audio is recorded or transcribed.</p>
          )}
          {!failed && !patient && state === 'unrequested' && (
            <Button variant="secondary" disabled={disabled} onClick={() => submit('askScribe')}>
              Ask for consent
            </Button>
          )}
          {!failed && patient && state === 'requested' && (
            <div className="room-actions">
              <Button
                variant="secondary"
                disabled={disabled}
                onClick={() => submit('allowScribe')}
              >
                Allow AI notes
              </Button>
              <Button
                variant="secondary"
                disabled={disabled}
                onClick={() => submit('declineScribe')}
              >
                Decline
              </Button>
            </div>
          )}
          {!failed && patient && state === 'granted' && (
            <Button
              variant="secondary"
              disabled={disabled}
              onClick={() => submit('withdrawScribe')}
            >
              Withdraw consent
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function PrescriptionReview({
  entry,
  patient,
  disabled,
  submit,
}: {
  entry: Entry;
  patient: boolean;
  disabled: boolean;
  submit: (action: ReviewAction) => void;
}) {
  const status = entry.prescription;
  if (!status || (!patient && status === 'none')) return null;
  const pending = status === 'pending';
  return (
    <div className="room-review">
      <div aria-live="polite" aria-atomic="true">
        {status === 'none' || pending ? (
          <>
            <h3>{pending ? 'Prescription request pending' : 'Prescription review'}</h3>
            <p>
              {!pending
                ? 'You can ask for one review during this visit. This exercise cannot issue a prescription.'
                : patient
                  ? 'Your clinician will review your request. The decision will appear here.'
                  : 'Approve or decline this simulated request before completing the visit.'}
            </p>
          </>
        ) : (
          <PrescriptionOutcome status={status} />
        )}
      </div>
      {status === 'none' && patient && (
        <Dialog
          trigger={<Button disabled={disabled}>Request review</Button>}
          title="Request a prescription review?"
          description="You can send one request per visit. You cannot withdraw it. This is a simulation."
          confirm="Send request"
          cancel="Go back"
          onConfirm={() => submit('request')}
        >
          <Details entry={entry} />
        </Dialog>
      )}
      {pending && !patient && (
        <div className="room-actions">
          {(['approved', 'declined'] as const).map((decision) => {
            const approve = decision === 'approved';
            const verb = approve ? 'Approve' : 'Decline';
            return (
              <Dialog
                key={decision}
                trigger={
                  <Button variant={approve ? 'primary' : 'secondary'} disabled={disabled}>
                    {verb}
                  </Button>
                }
                title={verb + ' this prescription request?'}
                description="The patient will see your decision immediately. It cannot be changed. No prescription will be issued."
                confirm={approve ? 'Confirm approval' : 'Confirm decline'}
                cancel="Go back"
                onConfirm={() => submit(decision)}
              >
                <Details entry={entry} />
              </Dialog>
            );
          })}
        </div>
      )}
    </div>
  );
}

type TextFields = { notes: string; summary: string; followUp: string };
type Draft = TextFields & {
  templateId: string;
  arrivalId: string;
  saved: TextFields;
  revision: number;
};
export function WaitingRoom({
  member,
  checking,
  recheck,
}: {
  member: Session;
  checking: boolean;
  recheck: () => void;
}) {
  const patient = member.role === 'patient';
  const [rows, setRows] = useState<Entry[]>();
  const [notice, setNotice] = useState<Notice>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const submitting = useRef(false);
  const last = useRef<Entry | undefined>(undefined);
  const [finished, setFinished] = useState(false);
  const [reading, setReading] = useState(true);
  const header = { 'x-clinic': member.clinic };
  function refresh() {
    setReading(true);
    setRevision((n) => n + 1);
  }
  // Serialize reads and fence responses from earlier sessions or before a write.
  useEffect(() => {
    if (checking || busy) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    const header = { 'x-clinic': member.clinic };
    const check = (response: Response) => {
      if (!signal.aborted && [401, 403].includes(response.status)) recheck();
      if (!response.ok) throw Error('Read failed');
    };
    async function poll() {
      try {
        if (document.hidden) return;
        const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) };
        const { response, data } = await api.GET('/consultation-room', {
          ...options,
          params: { header },
        });
        check(response);
        if (signal.aborted || submitting.current) return;
        if (
          !Array.isArray(data) ||
          (patient && data.length > 1) ||
          data.some(
            (row) =>
              !row.id ||
              !row.arrivalId ||
              !row.name ||
              !['waiting', 'called', 'in_progress'].includes(row.phase) ||
              !Number.isFinite(Date.parse(row.startsAt)) ||
              !Number.isFinite(Date.parse(row.arrivedAt)),
          )
        )
          throw Error('Invalid room');
        const current = data[0];
        if (patient && !current && last.current) {
          const previous = last.current;
          const history = await api.GET('/appointments/{id}', {
            ...options,
            params: { header, path: { id: previous.id } },
          });
          check(history.response);
          if (signal.aborted || submitting.current) return;
          const done = history.data?.state.status === 'completed';
          setFinished(done);
          setNotice(
            done
              ? undefined
              : {
                  tone: 'warning',
                  text: 'Your check-in has ended. Check your appointments before joining again.',
                },
          );
        }
        if (
          !patient &&
          current?.phase === 'in_progress' &&
          draft?.arrivalId !== current.arrivalId
        ) {
          const chart = await api.GET('/appointments/{id}/chart', {
            ...options,
            params: { header, path: { id: current.id } },
          });
          check(chart.response);
          if (signal.aborted || submitting.current) return;
          const notes = chart.data?.notes;
          if (typeof notes !== 'string') throw Error('Invalid chart');
          const fields = {
            notes,
            summary: chart.data?.summary ?? '',
            followUp: chart.data?.followUp ?? '',
          };
          setDraft({
            templateId: current.defaultTemplateId ?? 'soap-v1',
            arrivalId: current.arrivalId,
            ...fields,
            saved: fields,
            revision: chart.data?.revision ?? 0,
          });
        } else if (current?.phase !== 'in_progress') setDraft(undefined);
        if (current) {
          setFinished(false);
          if (patient && current.arrivalId !== last.current?.arrivalId) setNotice(undefined);
        }
        last.current = current;
        setRows(data);
        setFailed(false);
      } catch {
        if (!signal.aborted && !submitting.current) setFailed(true);
      } finally {
        if (!signal.aborted) {
          setReading(false);
          timer = window.setTimeout(
            () => void poll(),
            (last.current?.roomConsent ??
              last.current?.providerConsent ??
              last.current?.localConsent) === 'granted'
              ? 1200
              : 5000,
          );
        }
      }
    }
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [member, checking, recheck, busy, patient, revision, draft?.arrivalId]);

  async function act(action: Action, entry: Entry) {
    if (submitting.current || reading || failed) return;
    submitting.current = true;
    setBusy(true);
    setNotice(undefined);
    const params = { header, path: { id: entry.id } };
    const signal = AbortSignal.timeout(10000);
    const body = { arrivalId: entry.arrivalId };
    try {
      const send = () => {
        switch (action) {
          case 'call':
            return api.POST('/appointments/{id}/call', { params, body, signal });
          case 'leave':
            return api.POST('/appointments/{id}/leave', { params, body, signal });
          case 'start':
            return api.POST('/appointments/{id}/start', {
              params: { ...params, query: body },
              signal,
            });
          case 'request':
            return api.POST('/appointments/{id}/prescription', { params, signal });
          case 'askScribe':
          case 'allowScribe':
          case 'declineScribe':
          case 'withdrawScribe':
            return api.POST('/appointments/{id}/scribe-consent', {
              params,
              signal,
              body: {
                ...body,
                action: scribeActions[action],
                notice:
                  entry.roomNotice ??
                  (entry.providerConsent
                    ? 'oak-astra-v1'
                    : entry.localConsent
                      ? 'local-v1'
                      : 'demo-v1'),
              },
            });
          case 'approved':
          case 'declined':
            return api.POST('/appointments/{id}/prescription/decision', {
              params,
              signal,
              body: { decision: action },
            });
          case 'notes':
            return api.POST('/appointments/{id}/notes', {
              params,
              body: {
                notes: draft!.notes,
                summary: draft!.summary,
                followUp: draft!.followUp,
                expectedRevision: draft!.revision,
              },
              signal,
            });
          case 'complete':
            return api.POST('/appointments/{id}/complete', {
              params: { ...params, query: { expectedRevision: draft!.revision } },
              signal,
            });
        }
      };
      const { response, data } = await send();
      if ([401, 403].includes(response.status)) {
        recheck();
        return;
      }
      if (!response.ok) {
        setNotice({
          tone: 'warning',
          text:
            response.status === 422
              ? 'Save notes and a summary, then resolve any pending prescription before completing.'
              : response.status === 409 && (action === 'notes' || action === 'complete')
                ? 'This visit changed elsewhere. Reload the page to review the saved version. Reloading discards unsaved edits.'
                : 'The request was not confirmed. Review the updated room before trying again.',
        });
      } else if (action === 'notes') {
        if (!draft || !data || !('revision' in data) || data.revision !== draft.revision + 1)
          throw Error('Unconfirmed draft');
        const { notes, summary, followUp } = draft;
        setDraft({ ...draft, revision: data.revision, saved: { notes, summary, followUp } });
      } else if (action === 'complete') {
        setNotice({ tone: 'success', text: 'Consultation complete.' });
      } else if (action === 'leave') {
        last.current = undefined;
        setNotice({
          tone: 'success',
          text: patient
            ? 'You left the waiting room. Your appointment is still booked.'
            : 'Call released. The patient can check in again.',
        });
      }
    } catch {
      setNotice({
        tone: 'warning',
        text:
          action === 'notes'
            ? 'Save not confirmed. Reload this page to check the saved version before editing again.'
            : 'We lost the response. Check the latest status before trying again.',
      });
    } finally {
      submitting.current = false;
      setBusy(false);
      refresh();
    }
  }

  const current = rows?.[0];
  const active = current?.phase === 'waiting' ? undefined : current;
  const workspace = !patient && active?.phase === 'in_progress';
  const waiting = rows?.filter((e) => e.phase === 'waiting') ?? [];
  const disabled = busy || reading || failed;
  const dirty =
    draft &&
    (draft.saved.notes !== draft.notes ||
      draft.saved.summary !== draft.summary ||
      draft.saved.followUp !== draft.followUp);
  const saved = !!draft?.notes.trim() && !dirty;
  if (checking && !active?.video && !active?.roomMic && active?.phase !== 'in_progress')
    return (
      <main className="consultation-room">
        <Skeleton label="Checking your session" />
      </main>
    );
  function leave(entry: Entry) {
    return (
      <Dialog
        trigger={
          <Button variant="secondary" disabled={disabled}>
            {patient ? 'Leave waiting room' : 'Release call'}
          </Button>
        }
        title={patient ? 'Leave the waiting room?' : 'Release this call?'}
        description="The appointment stays booked. A new check-in will be needed."
        confirm={patient ? 'Yes, leave' : 'Yes, release call'}
        cancel="Go back"
        onConfirm={() => void act('leave', entry)}
      >
        <Details entry={entry} />
      </Dialog>
    );
  }
  const refreshButton = (
    <Button variant="ghost" onClick={refresh} disabled={busy || reading}>
      <RefreshCw size={16} aria-hidden /> Refresh
    </Button>
  );
  const updateLabel = 'Updates every 5 seconds · Sydney time';
  return (
    <main
      className={workspace ? 'consultation-room has-workspace' : 'consultation-room'}
      aria-hidden={checking}
      inert={checking}
    >
      {patient ? (
        <>
          <PatientHeading title="Waiting room">
            <p>{updateLabel}</p>
          </PatientHeading>
          <PatientTools clinic={member.clinic}>
            {!finished && <HistoryLink />}
            {refreshButton}
          </PatientTools>
        </>
      ) : (
        <>
          <div className="room-heading room-navigation">
            <a className="room-link" href={roomUrl(false)}>
              <ArrowLeft size={16} aria-hidden />
              My schedule
            </a>
            {!finished && <HistoryLink />}
            {workspace && refreshButton}
          </div>
          {!workspace && (
            <>
              <div className="room-heading">
                <h1 className="cf-title">Waiting room</h1>
                {refreshButton}
              </div>
              <p>{updateLabel}</p>
            </>
          )}
        </>
      )}
      {failed && (
        <Alert tone="danger">
          Could not refresh. Information may be out of date. Actions will resume when
          reconnected.
        </Alert>
      )}
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {!rows && !failed && <Skeleton label="Checking the waiting room" />}
      {rows && patient && (
        <section className="patient-room">
          <div aria-live="polite" aria-atomic="true">
            <h2 className="cf-heading">
              {current
                ? current.phase === 'waiting'
                  ? 'You’re checked in'
                  : current.phase === 'called'
                    ? current.location
                      ? 'Your clinician is ready'
                      : 'Your clinician has called you'
                    : 'Consultation in progress'
                : finished
                  ? 'Consultation complete'
                  : 'No active check-in'}
            </h2>
            {current && <Details entry={current} />}
          </div>
          <p>
            {!current
              ? finished
                ? 'Your summary is available in Visit history.'
                : 'Check in from a scheduled appointment.'
              : current.location
                ? current.phase === 'waiting'
                  ? 'Please take a seat at the practice. We’ll let you know here when your clinician is ready.'
                  : current.phase === 'called'
                    ? 'Please meet your clinician at reception.'
                    : 'You’re seeing your clinician in person. You can review any requests below.'
                : current.video && current.phase !== 'in_progress'
                  ? current.phase === 'waiting'
                    ? 'Stay here until your clinician calls you for video.'
                    : 'Your clinician will start the consultation shortly.'
                  : current.video && current.phase === 'in_progress'
                    ? current.video === 'ended'
                      ? 'Video ended. Your visit remains open until your clinician finishes the notes.'
                      : 'Only you and your clinician can join this video visit.'
                    : current.phase === 'waiting'
                      ? 'Stay on this page. We’ll let you know when your clinician calls you. Checking in early does not change your appointment time.'
                      : current.phase === 'called'
                        ? 'Stay here while your clinician starts the consultation. There is no video call in this exercise.'
                        : 'Your clinician is writing your visit notes. This page will update when the consultation ends.'}
          </p>
          {current?.phase === 'in_progress' && current.video && current.video !== 'ended' && (
            <VideoVisit
              key={'video-' + current.arrivalId}
              entry={current}
              member={member}
              recheck={recheck}
              refresh={refresh}
            />
          )}
          {current && current.phase !== 'in_progress' && leave(current)}
          {current?.phase === 'in_progress' && (
            <ScribeConsent
              entry={current}
              patient
              disabled={disabled}
              failed={failed}
              submit={(action) => void act(action, current)}
            />
          )}
          {current?.phase === 'in_progress' && (
            <PrescriptionReview
              key={current.arrivalId}
              entry={current}
              patient
              disabled={disabled}
              submit={(action) => void act(action, current)}
            />
          )}
          {finished && (
            <nav className="visit-links" aria-label="After your visit">
              <HistoryLink />
              <BillingLink />
            </nav>
          )}
        </section>
      )}
      {rows && !patient && (
        <>
          {active?.phase === 'called' && (
            <section className="room-active" key={active.arrivalId}>
              <h2 className="cf-heading" aria-live="polite">
                {active.location ? 'Meet the patient at reception' : 'Patient called'}
              </h2>
              <Details entry={active} />
              <RoomIntake
                key={active.intakeRevision}
                entry={active}
                member={member}
                recheck={recheck}
              />
              <div className="room-actions">
                <Button disabled={disabled} onClick={() => void act('start', active)}>
                  Start consultation
                </Button>
                {leave(active)}
              </div>
            </section>
          )}
          {active?.phase === 'in_progress' && draft?.arrivalId === active.arrivalId && (
            <ClinicalWorkspace
              key={active.arrivalId}
              entry={active}
              record={
                <MedicalRecord
                  member={member}
                  checking={checking}
                  recheck={recheck}
                  visit={active}
                />
              }
              identity={
                <div className="clinical-identity">
                  <h1 className="cf-title">{active.name}</h1>
                  <div>
                    <strong>
                      {active.location
                        ? 'In person · ' + active.location.name
                        : active.video
                          ? 'Video consultation'
                          : 'Consultation in progress'}
                    </strong>
                    {active.location && <span>{active.location.address}</span>}
                    <time dateTime={active.startsAt}>
                      {slot.format(new Date(active.startsAt))} · Sydney
                    </time>
                    <span>Checked in at {clock.format(new Date(active.arrivedAt))}</span>
                  </div>
                </div>
              }
              media={
                <>
                  {active.video &&
                    (active.video === 'ended' ? (
                      <p>Video ended. Finish your notes below.</p>
                    ) : (
                      <VideoVisit
                        key={active.arrivalId}
                        entry={active}
                        member={member}
                        recheck={recheck}
                        refresh={refresh}
                      />
                    ))}
                  {!failed &&
                    active.roomConsent === 'granted' &&
                    active.roomNotice &&
                    active.roomMic !== 'ended' &&
                    active.scribeStatus !== 'unavailable' && (
                      <RoomMicrophone
                        key={active.arrivalId + active.roomNotice}
                        entry={active}
                        member={member}
                        refresh={refresh}
                      />
                    )}
                </>
              }
              consent={
                <ScribeConsent
                  entry={active}
                  patient={false}
                  disabled={disabled}
                  failed={failed}
                  submit={(action) => void act(action, active)}
                />
              }
              tools={
                !failed &&
                !checking && (
                  <VisitNotes
                    key={[
                      active.arrivalId,
                      active.roomNotice,
                      active.roomConsent,
                      active.providerConsent,
                      active.localConsent,
                      active.scribeStatus,
                    ].join('/')}
                    templateId={draft.templateId}
                    select={(templateId) => setDraft({ ...draft, templateId })}
                    notes={draft.notes}
                    insert={(notes) => setDraft({ ...draft, notes })}
                    entry={active}
                    generate={async (templateId, signal, review) => {
                      const result = await api.POST('/appointments/{id}/note-drafts', {
                        params: { header, path: { id: active.id } },
                        signal,
                        body: { arrivalId: active.arrivalId, templateId, review },
                      });
                      if (!result.data) throw new Error('Draft unavailable');
                      return result.data;
                    }}
                    disabled={disabled}
                    remaining={20000 - draft.notes.length - (draft.notes ? 2 : 0)}
                    append={async (text) => {
                      if (submitting.current || disabled) return false;
                      submitting.current = true;
                      setBusy(true);
                      try {
                        const { data } = await api.GET('/consultation-room', {
                          params: { header },
                          signal: AbortSignal.timeout(10000),
                        });
                        if (
                          !data?.some(
                            (row) =>
                              row.id === active.id &&
                              row.arrivalId === active.arrivalId &&
                              (active.roomNotice
                                ? row.roomNotice === active.roomNotice && row.roomConsent
                                : active.providerConsent
                                  ? row.providerConsent
                                  : row.localConsent) === 'granted' &&
                              row.scribeStatus === 'listening' &&
                              (row.roomTurns ?? row.turns),
                          )
                        )
                          return false;
                        setDraft((current) =>
                          current?.arrivalId === active.arrivalId &&
                          current.notes === draft.notes
                            ? {
                                ...current,
                                notes: [current.notes, text].filter(Boolean).join('\n\n'),
                              }
                            : current,
                        );
                        return true;
                      } catch {
                        setFailed(true);
                        return false;
                      } finally {
                        submitting.current = false;
                        setBusy(false);
                        refresh();
                      }
                    }}
                  />
                )
              }
              intake={
                <RoomIntake
                  key={active.intakeRevision}
                  entry={active}
                  member={member}
                  recheck={recheck}
                />
              }
              prescription={
                <PrescriptionReview
                  entry={active}
                  patient={false}
                  disabled={disabled}
                  submit={(action) => void act(action, active)}
                />
              }
              draft={draft}
              edit={(fields) => setDraft({ ...draft, ...fields })}
              editingDisabled={busy}
              status={
                saved
                  ? draft.summary.trim()
                    ? active.prescription === 'pending'
                      ? 'Decide the prescription request to complete'
                      : 'Draft saved'
                    : 'Summary required to complete'
                  : dirty
                    ? 'Unsaved changes'
                    : 'Notes required'
              }
              actions={
                <>
                  <Button
                    variant={saved ? 'secondary' : 'primary'}
                    disabled={disabled || saved || !draft.notes.trim()}
                    onClick={() => void act('notes', active)}
                  >
                    Save draft
                  </Button>
                  <Dialog
                    key={active.prescription}
                    trigger={
                      <Button
                        disabled={
                          disabled ||
                          !saved ||
                          !draft.summary.trim() ||
                          active.prescription === 'pending'
                        }
                      >
                        Complete consultation
                      </Button>
                    }
                    title="Patient preview"
                    description="Check what the patient will see in visit history. Completing locks the visit, clears temporary drafts and creates a simulated invoice."
                    confirm="Yes, complete consultation"
                    cancel="Keep editing"
                    onConfirm={() => void act('complete', active)}
                  >
                    <Details entry={active} />
                    <SharedText summary={draft.summary} followUp={draft.followUp} />
                    <PrescriptionOutcome status={active.prescription} />
                  </Dialog>
                </>
              }
            />
          )}
          <section className="room-queue">
            <h2 className="cf-heading" aria-live="polite">
              Waiting ({waiting.length})
            </h2>
            <p>
              {!waiting.length
                ? 'No patients waiting. Checked-in patients will appear here.'
                : active
                  ? 'Finish the current call before calling another patient.'
                  : 'In appointment order. Call one patient at a time.'}
            </p>
            <ol>
              {waiting.map((entry) => (
                <li key={entry.arrivalId}>
                  <div className="waiting-person">
                    <Details entry={entry} />
                    <RoomIntake
                      key={entry.intakeRevision}
                      entry={entry}
                      member={member}
                      recheck={recheck}
                    />
                  </div>
                  <Button
                    disabled={disabled || !!active}
                    onClick={() => void act('call', entry)}
                  >
                    {entry.location ? 'Call from reception' : 'Call patient'}
                  </Button>
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
    </main>
  );
}
