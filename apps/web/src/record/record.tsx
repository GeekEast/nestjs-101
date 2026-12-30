import { useCallback, useEffect, useRef, useState } from 'react';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Button, Dialog, Skeleton } from '@careflow/ui';
import { BookOpen, Maximize2, Minimize2, RefreshCw, ShieldAlert } from 'lucide-react';
import { clinics, currentPortal, type Session } from '../portal-core/identity';
import { PatientHeading, PatientTools } from '../portal-core/patient-heading';
import { Summary, SharingSettings, allergyLabel, type Overview } from './overview';
import { Timeline, type Entry } from './timeline';
import { EntryForm, type FormState } from './entry-form';
import './record.css';

const api = createApiClient(currentPortal);
type Props = {
  member: Session;
  checking: boolean;
  recheck: () => void;
  visit?: { id: string; name: string };
};
type Page = 'Overview' | 'Timeline' | 'Sharing';

export function MedicalRecord({ member, checking, recheck, visit }: Props) {
  const { clinic } = member,
    appointmentId = visit?.id;
  const [data, setData] = useState<Overview>();
  const [view, setView] = useState<Page>('Overview');
  const [entry, setEntry] = useState<Entry>();
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [form, setForm] = useState<FormState>();
  const [loadingError, setLoadingError] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const read = useRef<AbortController | undefined>(undefined);
  const saving = useRef(false);
  const auth = useRef(recheck);
  useEffect(() => {
    auth.current = recheck;
  }, [recheck]);
  const refresh = useCallback(async () => {
    read.current?.abort();
    const ctrl = new AbortController();
    read.current = ctrl;
    try {
      const res = await api.GET('/medical-record', {
        params: { query: { appointmentId }, header: { 'x-clinic': clinic } },
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
      });
      if (ctrl.signal.aborted) return;
      if (res.response.status === 401) auth.current();
      if (!res.data || res.data.clinic !== clinic) throw Error();
      setData(res.data);
      setLoadingError(false);
    } catch {
      if (!ctrl.signal.aborted) {
        setLoadingError(true);
        setData(undefined);
      }
    }
  }, [appointmentId, clinic]);
  useEffect(() => {
    if (checking) {
      setData(undefined);
      return;
    }
    void refresh();
    const timer = setInterval(
      () => {
        if (!document.hidden && !saving.current) void refresh();
      },
      appointmentId ? 15000 : 60000,
    );
    return () => {
      clearInterval(timer);
      read.current?.abort();
    };
  }, [refresh, checking, appointmentId]);
  const header = { 'x-clinic': clinic };
  function navigate(tab: Page, item?: Entry) {
    setForm(undefined);
    setError('');
    setNotice('');
    setView(tab);
    setEntry(item);
  }
  async function save(request: () => Promise<{ response: Response }>, message: string) {
    if (saving.current || checking) return;
    saving.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    read.current?.abort();
    try {
      const { response } = await request();
      if (response.status === 401) {
        recheck();
        return;
      }
      if (!response.ok) {
        setError(
          response.status === 409
            ? view === 'Sharing' && !data?.linked
              ? 'This clinic may already have that username. Existing accounts cannot be merged.'
              : 'This record changed. Check the latest version before trying again.'
            : response.status === 400
              ? 'Check the details and try again.'
              : 'Unable to save. Check your access and refresh the record.',
        );
      } else {
        setForm(undefined);
        setNotice(message);
      }
    } catch {
      setError(
        'The change could not be confirmed. Check the latest record before trying again.',
      );
    } finally {
      await refresh();
      saving.current = false;
      setBusy(false);
    }
  }
  const destination = clinic === 'north' ? 'south' : 'north';
  const options = () => ({ params: { header }, signal: AbortSignal.timeout(12000) });
  function access() {
    if (!data || data.sharingRevision === undefined) return;
    if (!data.linked)
      void save(
        () => api.POST('/medical-record/join', { ...options(), body: { clinic: destination } }),
        'Joined ' + clinics[destination] + '. Sharing is off.',
      );
    else {
      const body = {
        clinic: destination,
        enabled: !data.sharing,
        expectedRevision: data.sharingRevision,
      } as const;
      void save(
        () => api.POST('/medical-record/sharing', { ...options(), body }),
        data.sharing ? 'Sharing stopped.' : 'Sharing enabled for ' + clinics[destination] + '.',
      );
    }
  }
  function review() {
    if (!data || !appointmentId) return;
    const body = {
      appointmentId,
      status: data.allergyStatus === 'unknown' ? 'none-known' : 'unknown',
      expectedRevision: data.allergyRevision,
    } as const;
    void save(
      () => api.POST('/medical-record/allergy-review', { ...options(), body }),
      'Allergy review saved.',
    );
  }
  function update(body: components['schemas']['EditRecord']) {
    void save(
      () => api.POST('/medical-record/entries', { ...options(), body }),
      'Record updated.',
    );
  }
  const tabs: Page[] = visit ? ['Overview', 'Timeline'] : ['Overview', 'Timeline', 'Sharing'];
  const issue = loadingError ? 'Record unavailable' : undefined;
  const allergy = data ? allergyLabel(data) : (issue ?? 'Checking allergies…');
  const warning =
    data?.allergyStatus === 'recorded' || data?.shared.some((x) => x.kind === 'allergy');
  const bar = (
    <span className="mr-alert" data-active={!!warning}>
      <ShieldAlert size={17} aria-hidden />
      {allergy}
    </span>
  );
  const body = (
    <div className="mr" inert={checking}>
      {!form && (
        <div className="mr-row mr-nav">
          <div role="group" aria-label="Record sections">
            {tabs.map((tab) => (
              <Button
                key={tab}
                variant="ghost"
                disabled={busy}
                aria-pressed={view === tab}
                onClick={() => navigate(tab)}
              >
                {tab}
              </Button>
            ))}
          </div>
          <div className="mr-buttons">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Refresh record"
              disabled={busy}
              onClick={() => {
                setNotice('');
                setError('');
                void refresh();
              }}
            >
              <RefreshCw size={16} aria-hidden />
            </Button>
            {visit && (
              <Button
                className="cf-panel-toggle"
                variant="ghost"
                disabled={busy}
                onClick={() => setFull((v) => !v)}
              >
                {full ? (
                  <Minimize2 size={16} aria-hidden />
                ) : (
                  <Maximize2 size={16} aria-hidden />
                )}
                {full ? 'Side panel' : 'Full record'}
              </Button>
            )}
          </div>
        </div>
      )}
      {notice && (
        <p role="status" className="mr-notice">
          {notice}
        </p>
      )}
      {error && !form && <Alert tone="danger">{error}</Alert>}
      {form && appointmentId ? (
        <EntryForm
          {...form}
          appointmentId={appointmentId}
          save={update}
          cancel={() => navigate('Overview')}
          busy={busy}
          error={issue ?? error}
        />
      ) : !data ? (
        issue ? (
          <p role="status">Could not load the record. Refresh to try again.</p>
        ) : (
          <Skeleton variant={visit ? 'line' : 'section'} label="Loading medical record" />
        )
      ) : view === 'Timeline' ? (
        <Timeline
          clinic={clinic}
          appointmentId={appointmentId}
          entry={entry}
          back={() => navigate('Overview')}
        />
      ) : view === 'Sharing' ? (
        <SharingSettings
          serviceFirst={!!member.workplaces}
          record={data}
          change={access}
          busy={busy}
        />
      ) : (
        <Summary
          record={data}
          busy={busy}
          review={review}
          edit={
            visit
              ? (state) => {
                  setError('');
                  setNotice('');
                  setForm(state);
                }
              : undefined
          }
          history={(item) => navigate('Timeline', item)}
        />
      )}
    </div>
  );
  if (!visit)
    return (
      <main className="mr-health" inert={checking}>
        <PatientHeading title="My health">
          <p>
            {member.name} · {clinics[clinic]}
          </p>
        </PatientHeading>
        <PatientTools clinic={clinic}>{bar}</PatientTools>
        {body}
      </main>
    );
  return (
    <div className="mr-strip">
      <Dialog
        presentation={full ? 'full' : 'panel'}
        open={open}
        onOpenChange={(next) => {
          if (busy || checking) return;
          if (!next && form) {
            setError('Save or cancel this entry before closing the record.');
            return;
          }
          if (next) {
            navigate('Overview');
            setFull(false);
            void refresh();
          }
          setOpen(next);
        }}
        trigger={
          <Button variant="secondary">
            <BookOpen size={17} aria-hidden />
            Patient record
          </Button>
        }
        title={visit.name}
        description={'Patient record · ' + clinics[clinic]}
      >
        {body}
      </Dialog>
      {bar}
    </div>
  );
}
