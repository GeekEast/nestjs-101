import { useEffect, useId, useRef, useState } from 'react';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Button, Skeleton, TextField } from '@careflow/ui';
import { ChevronDown, Check } from 'lucide-react';
import { currentPortal, type Session } from '../portal-core/identity';
type Visit = components['schemas']['AppointmentView'];
import './intake.css';

type Answers = components['schemas']['IntakeAnswers'];
type Intake = components['schemas']['PatientIntake'];
type Submitted = components['schemas']['SubmittedIntake'];
type Access = { member: Session; recheck: () => void };
const api = createApiClient(currentPortal);
const empty: Answers = {
  reason: '',
  symptoms: '',
  duration: '',
  allergies: '',
  medications: '',
};
const labels = {
  reason: 'Reason for visit',
  symptoms: 'Symptoms or concerns',
  duration: 'How long',
  allergies: 'Allergies',
  medications: 'Current medications',
};
function answers(data: Intake): Answers {
  const { reason, symptoms, duration, allergies, medications } =
    data.draft ?? data.submitted ?? empty;
  return { reason, symptoms, duration, allergies, medications };
}

export function PatientPreparation({
  member,
  visit,
  recheck,
  disabled,
}: Access & { visit: Visit; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<Intake>();
  const [fields, setFields] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [required, setRequired] = useState(false);
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState('');
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  const status = state
    ? state.draft
      ? 'draft'
      : state.submitted
        ? 'submitted'
        : undefined
    : visit.intakeStatus;
  useEffect(() => {
    if (!open || state) return;
    const ctrl = new AbortController();
    api
      .GET('/appointments/{id}/intake', {
        params: { path: { id: visit.id }, header: { 'x-clinic': member.clinic } },
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
      })
      .then(({ response, data }) => {
        if (ctrl.signal.aborted) return;
        if ([401, 403].includes(response.status)) return recheck();
        if (!response.ok || !data || !Number.isSafeInteger(data.revision))
          throw Error('Unavailable');
        setFields(answers(data));
        setState(data);
        setError('');
      })
      .catch(() => {
        if (!ctrl.signal.aborted)
          setError('We could not load your answers. Check that the visit is still scheduled.');
      });
    return () => ctrl.abort();
  }, [member, visit.id, open, state, retry, recheck]);

  async function save(action: 'draft' | 'submit') {
    if (!state || saving || disabled || error) return;
    if (action === 'submit' && !fields.reason.trim()) {
      setRequired(true);
      document.getElementById(id)?.querySelector('input')?.focus();
      return;
    }
    setSaving(true);
    try {
      const { response, data } = await api.POST('/appointments/{id}/intake', {
        params: { path: { id: visit.id }, header: { 'x-clinic': member.clinic } },
        body: { ...fields, action, expectedRevision: state.revision },
        signal: AbortSignal.timeout(10000),
      });
      if ([401, 403].includes(response.status)) return recheck();
      if (response.status === 409)
        return setError(
          'Your answers or visit changed. Reload the latest version before editing again.',
        );
      if (!response.ok || !data || data.revision !== state.revision + 1)
        throw Error('Unconfirmed');
      setState(data);
      setFields(answers(data));
      setRequired(false);
      setNotice(
        action === 'draft'
          ? 'Draft saved. Only you can see these edits.'
          : 'Shared with your clinician.',
      );
      setOpen(false);
      requestAnimationFrame(() => toggle.current?.focus());
    } catch {
      setError('We could not confirm the save. Check the latest answers before trying again.');
    } finally {
      setSaving(false);
    }
  }
  const locked = disabled || saving || !!error;
  const field = (key: keyof Answers) => ({
    value: fields[key],
    disabled: locked,
    onChange: (e: { target: { value: string } }) => {
      setFields({ ...fields, [key]: e.target.value });
      if (key === 'reason') setRequired(false);
    },
  });
  return (
    <div className="intake">
      <button
        type="button"
        ref={toggle}
        className="intake-toggle"
        disabled={disabled || saving}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setNotice('');
          setOpen(!open);
        }}
      >
        {status === 'submitted' ? <Check size={18} aria-hidden /> : null}
        {status === 'submitted'
          ? 'Review shared answers'
          : status === 'draft'
            ? 'Continue your draft'
            : 'Prepare for your visit'}
        <ChevronDown size={17} aria-hidden />
      </button>
      <span role="status">
        {notice || (!open && !status ? 'Optional before check-in' : '')}
      </span>
      <div id={id} hidden={!open}>
        {open && !state && !error && <Skeleton label="Loading your answers" />}
        {state && (
          <form autoComplete="off" onSubmit={(e) => e.preventDefault()}>
            <p>
              {state.submitted
                ? 'Your clinician can see your last submission. Share again to replace it.'
                : 'Only you can see a draft. Share your answers with your clinician before the consultation starts.'}{' '}
              Use fictional details only.
            </p>
            <TextField
              label={labels.reason}
              maxLength={120}
              error={required ? 'Add a reason before sharing.' : undefined}
              {...field('reason')}
            />
            <div className="intake-fields">
              <label>
                {labels.symptoms}
                <textarea rows={3} maxLength={800} {...field('symptoms')} />
              </label>
              <TextField
                label="How long have you had them?"
                maxLength={80}
                {...field('duration')}
              />
              <label>
                {labels.allergies}
                <textarea rows={2} maxLength={400} {...field('allergies')} />
              </label>
              <label>
                {labels.medications}
                <textarea rows={2} maxLength={400} {...field('medications')} />
              </label>
            </div>
            <div className="room-actions">
              <Button onClick={() => void save('submit')} disabled={locked}>
                Share with clinician
              </Button>
              <Button variant="secondary" disabled={locked} onClick={() => void save('draft')}>
                Save draft
              </Button>
            </div>
          </form>
        )}
        {error && (
          <>
            <Alert tone="warning">{error}</Alert>
            <Button
              variant="secondary"
              onClick={() => {
                setState(undefined);
                setError('');
                setRequired(false);
                setRetry((n) => n + 1);
              }}
            >
              {state ? 'Discard edits and reload' : 'Try again'}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export function IntakeDetails({ data }: { data: Submitted }) {
  return (
    <dl className="intake-answers">
      {Object.entries(labels).map(([key, label]) => {
        const value = data[key as keyof Answers];
        return value ? (
          <div key={key}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ) : null;
      })}
    </dl>
  );
}

export function RoomIntake({
  entry,
  member,
  recheck,
}: Access & { entry: components['schemas']['RoomEntry'] }) {
  const [data, setData] = useState<Submitted>();
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open || !entry.reason) return;
    const ctrl = new AbortController();
    api
      .GET('/appointments/{id}/chart', {
        params: { path: { id: entry.id }, header: { 'x-clinic': member.clinic } },
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
      })
      .then(({ response, data }) => {
        if (ctrl.signal.aborted) return;
        if ([401, 403].includes(response.status)) return recheck();
        if (!response.ok || !data?.intake || data.intake.revision !== entry.intakeRevision)
          throw Error('Changed');
        setData(data.intake);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [open, member, recheck, entry.id, entry.reason, entry.intakeRevision]);
  if (!entry.reason) return null;
  return (
    <details
      className="intake-read"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        setFailed(false);
        setData(undefined);
      }}
    >
      <summary>Patient answers · {entry.reason}</summary>
      {open &&
        (failed ? (
          <Alert tone="warning">
            Answers unavailable. Refresh the waiting room and reopen.
          </Alert>
        ) : data ? (
          <IntakeDetails data={data} />
        ) : (
          <Skeleton label="Loading patient answers" />
        ))}
    </details>
  );
}
