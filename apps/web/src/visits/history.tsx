import { VisitTerms } from '../booking';
import { useEffect, useRef, useState } from 'react';
import { PatientHeading, PatientTools } from '../patient/patient-heading';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Button, Skeleton } from '@careflow/ui';
import { ArrowLeft, ArrowRight, ChevronDown } from 'lucide-react';
import { IntakeDetails } from './intake';

import { currentPortal, clinicFromUrl, type Session } from '../patient/identity';
import './history.css';

const api = createApiClient(currentPortal);
type RecordRow = components['schemas']['VisitRecord'];
type Chart = components['schemas']['ChartView'];
const date = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Sydney',
  dateStyle: 'medium',
  timeStyle: 'short',
});
const size = 8;

export function HistoryLink() {
  return (
    <a
      className="room-link"
      href={location.pathname + '?clinic=' + clinicFromUrl() + '&view=history'}
    >
      Visit history <ArrowRight size={16} aria-hidden />
    </a>
  );
}

export function PrescriptionOutcome({ status }: { status: Chart['prescription'] | undefined }) {
  if (status !== 'approved' && status !== 'declined') return null;
  return (
    <div className="visit-text">
      <h3>Prescription request {status}</h3>
      <p>Simulation only. No prescription was issued.</p>
    </div>
  );
}

export function SharedText({ summary, followUp }: Pick<Chart, 'summary' | 'followUp'>) {
  return (
    <div className="visit-text">
      <h3>Consultation summary</h3>
      <p>{summary?.trim() ? summary : 'No summary was provided for this visit.'}</p>
      {followUp?.trim() && (
        <>
          <h3>Follow-up instructions</h3>
          <p>{followUp}</p>
        </>
      )}
    </div>
  );
}

type Access = { member: Session; recheck: () => void };
function VisitDetail({ row, member, recheck }: Access & { row: RecordRow }) {
  const [chart, setChart] = useState<Chart>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const patient = member.role === 'patient';
  useEffect(() => {
    const ctrl = new AbortController();
    api
      .GET('/appointments/{id}/chart', {
        params: { path: { id: row.id }, header: { 'x-clinic': member.clinic } },
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
      })
      .then(({ response, data }) => {
        if (ctrl.signal.aborted) return;
        if ([401, 403].includes(response.status)) return recheck();
        if (!response.ok || !data) throw Error('Chart unavailable');
        setChart(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError(true);
      });
    return () => ctrl.abort();
  }, [member, row.id, retry, recheck]);
  if (error)
    return (
      <>
        <Alert tone="danger">We could not load this visit.</Alert>
        <Button
          onClick={() => {
            setError(false);
            setRetry((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </>
    );
  if (!chart) return <Skeleton label="Loading visit details" />;
  return (
    <>
      <p className="visit-meta">Appointment · {date.format(new Date(row.startsAt))}</p>
      <VisitTerms terms={row.terms} />
      <SharedText summary={chart.summary} followUp={chart.followUp} />
      <PrescriptionOutcome status={chart.prescription} />
      {chart.intake && (
        <details className="intake-read">
          <summary>
            {patient ? 'Your answers before the visit' : 'Patient answers before the visit'}
          </summary>
          <IntakeDetails data={chart.intake} />
        </details>
      )}
      {patient ? (
        <a
          className="room-link"
          href={
            '/patient?clinic=' +
            member.clinic +
            '&doctorId=' +
            encodeURIComponent(row.doctorId) +
            (row.terms ? '&optionId=' + encodeURIComponent(row.terms.optionId) : '') +
            '#book-title'
          }
        >
          Book again with {row.name} <ArrowRight size={16} aria-hidden />
        </a>
      ) : (
        <div className="visit-text internal-text">
          <h3>Internal notes</h3>
          <p>{chart.notes}</p>
        </div>
      )}
    </>
  );
}

export function useRecentVisits(
  { member, checking, recheck }: Access & { checking: boolean },
  page = 0,
) {
  const [result, setResult] = useState<{ owner: Session; rows: RecordRow[] }>();

  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);
  const rows = result?.owner === member ? result.rows : undefined;
  const patient = member.role === 'patient';
  useEffect(() => {
    if (checking) return;
    const ctrl = new AbortController();
    api
      .GET('/visits', {
        params: {
          header: { 'x-clinic': member.clinic },
          query: { limit: size + 1, offset: page * size },
        },
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
      })
      .then(({ response, data }) => {
        if (ctrl.signal.aborted) return;
        if ([401, 403].includes(response.status)) return recheck();
        if (
          !response.ok ||
          !Array.isArray(data) ||
          data.some(
            (row) =>
              row.status !== 'completed' ||
              !row.name ||
              !row.id ||
              !row.doctorId ||
              !Number.isFinite(Date.parse(row.completedAt)) ||
              !Number.isFinite(Date.parse(row.startsAt)) ||
              (!patient && row.doctorId !== member.id),
          )
        )
          throw Error('Unexpected visit list');
        setResult({ owner: member, rows: data });
        setError(false);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError(true);
      });
    return () => ctrl.abort();
  }, [checking, member, patient, page, retry, recheck]);
  return { rows, error, setError, setRetry, setResult };
}
export function VisitHistory({ member, checking, recheck }: Access & { checking: boolean }) {
  const title = useRef<HTMLHeadingElement>(null);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string>();
  const patient = member.role === 'patient';
  const { rows, error, setError, setRetry, setResult } = useRecentVisits(
    { member, checking, recheck },
    page,
  );
  function changePage(next: number) {
    setSelected(undefined);
    setResult(undefined);
    setPage(next);
    title.current?.focus();
  }
  if (checking)
    return (
      <main className="visit-history">
        <Skeleton label="Checking your session" />
      </main>
    );
  return (
    <main className="visit-history">
      {patient ? (
        <>
          <PatientHeading title="Visit history" headingRef={title}>
            <p>Completed consultations · Most recent first · Sydney time</p>
          </PatientHeading>
          <PatientTools clinic={member.clinic} />
        </>
      ) : (
        <>
          <div className="room-heading">
            <a className="room-link" href={location.pathname + '?clinic=' + member.clinic}>
              <ArrowLeft size={16} aria-hidden />
              My schedule
            </a>
          </div>
          <h1 className="cf-title" ref={title} tabIndex={-1}>
            Visit history
          </h1>
          <p className="visit-meta">
            Completed consultations · Most recent first · Sydney time
          </p>
        </>
      )}
      {error ? (
        <>
          <Alert tone="danger">We could not load your visit history.</Alert>
          <Button
            onClick={() => {
              setError(false);
              setRetry((n) => n + 1);
            }}
          >
            Try again
          </Button>
        </>
      ) : !rows ? (
        <Skeleton label="Loading visits" />
      ) : (
        <>
          {!rows.length && (
            <p className="history-empty">
              No completed visits yet. Your visits will appear here after the consultation ends.
            </p>
          )}
          <ol>
            {rows.slice(0, size).map((row) => {
              const expanded = selected === row.id;
              return (
                <li key={row.id}>
                  <button
                    className="history-row"
                    aria-expanded={expanded}
                    onClick={() => setSelected(expanded ? undefined : row.id)}
                  >
                    <time dateTime={row.completedAt}>
                      {date.format(new Date(row.completedAt))}
                    </time>
                    <strong>{row.name}</strong>
                    <span>Completed</span>
                    <ChevronDown size={20} aria-hidden />
                  </button>
                  {expanded && (
                    <div className="history-detail">
                      <VisitDetail row={row} member={member} recheck={recheck} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          {(page > 0 || rows.length > size) && (
            <nav aria-label="Visit pages">
              <Button variant="secondary" disabled={!page} onClick={() => changePage(page - 1)}>
                Newer visits
              </Button>
              <Button
                variant="secondary"
                disabled={rows.length <= size || (page + 1) * size > 10000}
                onClick={() => changePage(page + 1)}
              >
                Older visits
              </Button>
            </nav>
          )}
        </>
      )}
    </main>
  );
}
