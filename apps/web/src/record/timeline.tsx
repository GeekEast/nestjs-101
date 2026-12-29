import { useEffect, useState } from 'react';
import { Button, SelectField, TextField, Alert, Skeleton } from '@careflow/ui';
import { ArrowLeft, ArrowRight, History } from 'lucide-react';
import { createApiClient, type components } from '@careflow/api-client';
import { currentPortal, type Clinic } from '../portal-core/identity';
import { words } from './entry-form';
const api = createApiClient(currentPortal);
const date = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Australia/Sydney',
});
export function when(value: string) {
  return date.format(new Date(value));
}
export type Entry = components['schemas']['RecordChange'];
export function Attribution({ item }: { item: Entry }) {
  return (
    <span className="mr-by">
      {item.author} · <time dateTime={item.recordedAt}>{when(item.recordedAt)}</time>
      {item.source && ' · ' + words(item.source) + ' reported'}
    </span>
  );
}
export function Visit({ item }: { item: Entry }) {
  return (
    <article className="mr-visit">
      <h4>
        {item.mode === 'in_person'
          ? 'In person'
          : item.mode
            ? words(item.mode) + ' consultation'
            : 'Consultation'}
      </h4>
      <Attribution item={item} />
      <p>{item.detail || 'No published summary for this visit.'}</p>
      {item.followUp && (
        <p>
          <strong>Follow-up</strong> · {item.followUp}
        </p>
      )}
    </article>
  );
}
export function Timeline({
  clinic,
  appointmentId,
  entry,
  back,
}: {
  clinic: Clinic;
  appointmentId?: string;
  entry?: Entry;
  back: () => void;
}) {
  const [kind, setKind] = useState<Entry['kind'] | ''>('');
  const [days, setDays] = useState('');
  const [clinician, setClinician] = useState('');
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<components['schemas']['TimelinePage']>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    setData(undefined);
    setFailed(false);
    const timer = setTimeout(
      async () => {
        try {
          const result = await api.GET('/medical-record/timeline', {
            params: {
              query: {
                appointmentId,
                entryId: entry?.entryId,
                kind: kind || undefined,
                days: days ? Number(days) : undefined,
                clinician: clinician.trim() || undefined,
                offset,
              },
              header: { 'x-clinic': clinic },
            },
            signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
          });
          if (!result.data) throw Error();
          if (!ctrl.signal.aborted) setData(result.data);
        } catch {
          if (!ctrl.signal.aborted) setFailed(true);
        }
      },
      clinician ? 260 : 0,
    );
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [clinic, appointmentId, entry, kind, days, clinician, offset, attempt]);
  return (
    <section className="mr-history">
      {entry ? (
        <>
          <Button variant="ghost" onClick={back}>
            <ArrowLeft aria-hidden size={16} />
            Overview
          </Button>
          <h3 className="cf-heading">Changes to {entry.label}</h3>
        </>
      ) : (
        <>
          <h3 className="cf-heading">Clinical timeline</h3>
          <div className="mr-filters">
            <SelectField
              label="Activity"
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as Entry['kind'] | '');
                setOffset(0);
              }}
            >
              <option value="">All activity</option>
              <option value="visit">Visits</option>
              <option value="allergy">Allergies</option>
              <option value="review">Allergy reviews</option>
              <option value="condition">Conditions</option>
              <option value="medication">Medications</option>
            </SelectField>
            <SelectField
              label="Period"
              value={days}
              onChange={(e) => {
                setDays(e.target.value);
                setOffset(0);
              }}
            >
              <option value="">All time</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
              <option value="365">Last year</option>
            </SelectField>
            <TextField
              label="Clinician"
              type="search"
              maxLength={64}
              placeholder="Any clinician"
              value={clinician}
              onChange={(e) => {
                setClinician(e.target.value);
                setOffset(0);
              }}
            />
          </div>
        </>
      )}
      {failed ? (
        <>
          <Alert tone="danger">Timeline unavailable.</Alert>
          <Button onClick={() => setAttempt((i) => i + 1)}>Retry</Button>
        </>
      ) : !data ? (
        <Skeleton label="Loading activity" />
      ) : (
        <>
          {!data.items.length && <p>No matching activity.</p>}
          <ol className="mr-feed">
            {data.items.map((item) => (
              <li key={item.entryId + item.revision}>
                {item.kind === 'visit' ? (
                  <Visit item={item} />
                ) : (
                  <>
                    <h4>
                      {item.label} · {words(item.status)}
                    </h4>
                    <Attribution item={item} />
                    <p>
                      {[
                        item.detail,
                        item.severity && words(item.severity),
                        item.verification && words(item.verification),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {item.reason && <p>Change · {item.reason}</p>}
                    {item.kind !== 'review' && (
                      <small>
                        <History size={14} aria-hidden /> {words(item.kind)} · Revision{' '}
                        {item.revision}
                      </small>
                    )}
                  </>
                )}
              </li>
            ))}
          </ol>
          {(data.more || offset > 0) && (
            <div className="mr-buttons">
              <Button
                variant="secondary"
                disabled={!offset}
                onClick={() => setOffset((i) => i - 15)}
              >
                <ArrowLeft size={14} aria-hidden />
                Newer
              </Button>
              <Button
                variant="secondary"
                disabled={!data.more}
                onClick={() => setOffset((i) => i + 15)}
              >
                Older
                <ArrowRight size={14} aria-hidden />
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
