import { useState } from 'react';
import { ArrowLeft, ChevronRight, History } from 'lucide-react';
import { Badge, Button, Card } from '@careflow/ui';
import { PatientHeading } from '../portal-core/patient-heading';
import { fee, VisitTerms } from '../booking';
import {
  billingState,
  Book,
  Commands,
  Doctor,
  Empty,
  Find,
  Heading,
  Messages,
  Mode,
  Person,
  State,
  Status,
  Tabs,
} from './shared';
import { match, stamp, useRead, useDesk, type Member, type Visit } from './desk';

function VisitLine({ v, billing = false }: { v: Visit; billing?: boolean }) {
  const { visit } = useDesk();
  return (
    <button className="linelink" onClick={() => visit(v)}>
      <span>
        <b>{stamp(v.startsAt)}</b>
        <small>{v.doctor.name}</small>
      </span>
      {billing && v.invoice ? (
        <span>
          <b>{fee(v.invoice.cents)}</b>
          <small>{billingState(v)}</small>
        </span>
      ) : (
        <Status v={v} />
      )}
      <ChevronRight size={16} />
    </button>
  );
}
export function PatientList({
  value,
  pick,
  active,
}: {
  value: string;
  pick: (p: Member) => void;
  active?: string;
}) {
  const { data, error } = useRead('patients', value, true, 180);
  if (!data) return <State error={error} label="Loading patients" />;
  return data.length ? (
    <div className="ptrows">
      {data.map((p) => (
        <button
          key={p.id}
          className="patientrow"
          aria-pressed={active === p.id}
          onClick={() => pick(p)}
        >
          <Person p={p} />
          <ChevronRight size={16} />
        </button>
      ))}
      {data.length === 30 && (
        <small>First 30 matches. Refine your search for more precise results.</small>
      )}
    </div>
  ) : (
    <Empty>No matching patients. Check the clinic and username.</Empty>
  );
}
const patientTabs = ['Visits', 'Messages', 'Billing'] as const;
function PatientCard({ id }: { id: string }) {
  const { data, error } = useRead('patient', id);
  const [tab, choose] = useState<(typeof patientTabs)[number]>('Visits');
  if (!data) return <State error={error} />;
  const { patient, visits } = data,
    current =
      visits.find((v) => v.status === 'in_progress' || v.arrived) ??
      visits.find((v) => v.status === 'scheduled');
  const rest = visits.filter((v) => v !== current);
  return (
    <Card className="record">
      <div className="between">
        <Person p={patient} />
        <Book patient={patient} />
      </div>
      <Tabs values={patientTabs} choice={tab} onChange={choose} />
      {tab === 'Visits' ? (
        <>
          {current ? (
            <div className="nextvisit">
              <div className="between">
                <span>
                  {current.arrived || current.status === 'in_progress'
                    ? 'Current visit'
                    : 'Next visit'}
                </span>
                <Status v={current} />
              </div>
              <h2 className="cf-heading">{stamp(current.startsAt)}</h2>
              <VisitTerms terms={current.terms ?? undefined} />
              <div className="doctorline">
                <Doctor d={current.doctor} />
                <Mode v={current} />
              </div>
              <Commands v={current} />
            </div>
          ) : (
            <Empty>No upcoming visits.</Empty>
          )}
          {rest.length > 0 && (
            <div className="others">
              <h3>Other visits</h3>
              {rest.map((v) => (
                <VisitLine key={v.id} v={v} />
              ))}
            </div>
          )}
        </>
      ) : tab === 'Messages' ? (
        visits.some((v) => v.messages.length) ? (
          visits
            .filter((v) => v.messages.length)
            .map((v) => (
              <div key={v.id} className="msgitem">
                <b>
                  {stamp(v.startsAt)} · {v.doctor.name}
                </b>
                <Messages v={v} />
              </div>
            ))
        ) : (
          <Empty>No messages for the current visit versions.</Empty>
        )
      ) : visits.some((v) => v.invoice) ? (
        visits.filter((v) => v.invoice).map((v) => <VisitLine key={v.id} v={v} billing />)
      ) : (
        <Empty>No invoices yet.</Empty>
      )}
      {visits.length === 100 && <small>Showing 100 visits, active first.</small>}
    </Card>
  );
}
export function Patients({ initial }: { initial?: Member }) {
  const [query, search] = useState(''),
    [selected, pick] = useState(initial);
  return (
    <div className={'patientpage ' + (selected ? 'push' : '')}>
      <PatientHeading title="Patients">
        <p>Search your clinic’s patient directory.</p>
      </PatientHeading>
      <div className="split patientcols">
        <div className="listzone">
          <Find
            value={query}
            onChange={(text) => {
              search(text);
              pick(undefined);
            }}
          />
          <PatientList value={query} pick={pick} active={selected?.id} />
        </div>
        <aside className="inspect">
          {selected ? (
            <>
              <Button variant="ghost" className="back" onClick={() => pick(undefined)}>
                <ArrowLeft size={16} />
                Patients
              </Button>
              <PatientCard key={selected.id} id={selected.id} />
            </>
          ) : (
            <Empty>Select a patient to see their visits, messages and invoices.</Empty>
          )}
        </aside>
      </div>
    </div>
  );
}
const filters = ['All', 'Review', 'Unpaid', 'Paid', 'Refunded'] as const;
export function Billing() {
  const { data, error } = useRead('invoices'),
    { visit } = useDesk();
  const [filter, choose] = useState<(typeof filters)[number]>('All'),
    [q, search] = useState('');
  const list = data?.filter(
    (v) =>
      match(v.patient, q) &&
      (filter === 'All' ||
        (filter === 'Review'
          ? v.invoice?.review && !v.invoice.reviewedAt
          : filter === 'Unpaid'
            ? v.invoice?.status === 'pending'
            : billingState(v) === filter)),
  );
  return (
    <div className="narrow">
      <Heading title="Billing" sub="Open reviews first · Latest 100 invoices · AUD" />
      <Find value={q} onChange={search} />
      <Tabs choice={filter} values={filters} onChange={choose} />
      {!list ? (
        <State error={error} label="Loading invoices" />
      ) : list.length ? (
        list.map((v) => (
          <button key={v.id} className="linelink" onClick={() => visit(v)}>
            <Person p={v.patient} />
            <span className="invoice-date">{stamp(v.startsAt)}</span>
            <span>
              <b>{fee(v.invoice!.cents)}</b>
              <small>
                {billingState(v)}
                {v.invoice?.stripe ? ' · Stripe' : ''}
              </small>
              {v.invoice?.review && !v.invoice.reviewedAt && (
                <Badge tone="warning">Review</Badge>
              )}
            </span>
            <ChevronRight size={16} />
          </button>
        ))
      ) : (
        <Empty>No matching invoices.</Empty>
      )}
    </div>
  );
}
const actions: Record<string, string> = {
  booked: 'Visit booked',
  rescheduled: 'Visit rescheduled',
  cancelled: 'Visit cancelled',
  'room.check-in': 'Patient checked in',
  'billing.review': 'Review requested',
  'billing.resolved': 'Invoice reviewed',
  'refund.simulate': 'Simulated refund',
  'refund.requested': 'Test refund requested',
  'refund.retry': 'Test refund reconciliation retried',
  'refund.succeeded': 'Test refund confirmed',
  'refund.exception': 'Test refund needs attention',
  'email.check': 'Email check requested',
  'follow_up.callback': 'Callback agreed',
  'follow_up.unreachable': 'Unable to reach patient',
  'follow_up.review': 'Clinician review requested',
  'follow_up.decline': 'Patient declined follow-up',
};
export function Activity() {
  const { data, error } = useRead('activity'),
    { patient } = useDesk();
  const [q, search] = useState('');
  const list = data?.filter(
    (a) => match(a.patient, q) || actions[a.action]?.toLowerCase().includes(q.toLowerCase()),
  );
  return (
    <div className="narrow">
      <Heading title="Activity" sub="Last 100 support actions · Sydney time" />
      <Find value={q} onChange={search} label="Find a patient or action" />
      {!list ? (
        <State error={error} label="Loading activity" />
      ) : list.length ? (
        list.map((a, i) => (
          <button key={i} className="linelink" onClick={() => patient(a.patient)}>
            <History size={18} />
            <span>
              <b>
                {actions[a.action] ?? a.action} · {a.patient.name}
              </b>
              <small>
                {stamp(a.at)} · {a.staff}
                {a.reason ? ' · ' + a.reason : ''}
              </small>
            </span>
            <ChevronRight size={16} />
          </button>
        ))
      ) : (
        <Empty>No matching support activity.</Empty>
      )}
    </div>
  );
}
