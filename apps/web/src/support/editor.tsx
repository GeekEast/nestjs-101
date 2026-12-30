import { useRef, useState } from 'react';
import { Alert, Button, Card, SelectField } from '@careflow/ui';
import { ArrowLeft, Check, MapPin } from 'lucide-react';
import { outside } from '../portal-core/follow-ups';
import { BookingOptions, fee, SessionChanged, VisitTerms } from '../booking';
import { PatientList } from './people';
import { Doctor, Empty, Find, Heading, Person, State, Week } from './shared';
import { localDay, save, stamp, time, useDesk, useRead, type Member, type Task } from './desk';

const labels = {
  book: ['Book a visit', 'Confirm booking', 'Visit booked'],
  move: ['Reschedule visit', 'Confirm new time', 'Visit rescheduled'],
  cancel: ['Cancel visit', 'Confirm cancellation', 'Visit cancelled'],
  arrive: ['Check in patient', 'Confirm check-in', 'Patient checked in'],
  retry: ['Check email delivery', 'Check delivery', 'Delivery check finished'],
  review: ['Request billing review', 'Send for review', 'Review requested'],
  refund: ['Refund simulated payment', 'Confirm refund', 'Simulated refund recorded'],
  resolve: ['Resolve billing review', 'Mark reviewed', 'Invoice reviewed'],
};
const change = ['Patient request', 'Clinic change', 'Booking correction'];
const reasons: Partial<Record<Task['kind'], string[]>> = {
  move: change,
  cancel: change,
  review: ['Payment status unclear', 'Refund requested', 'Billing error'],
  refund: ['Duplicate charge', 'Billing error', 'Service not provided'],
};
const guidance: Partial<Record<Task['kind'], string>> = {
  move: 'The original booking is held until the new time is confirmed.',
  cancel: 'This releases the appointment time for another patient.',
  arrive: 'The patient will appear in the clinician’s waiting room.',
  refund: 'Full simulated refund. No money will move.',
  resolve: 'Close this request without changing the payment status.',
  review: 'Send this invoice to a manager without changing the payment status.',
};
type Props = {
  task: Task;
  back: () => void;
  done: (message: string) => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
};
export function Editor({ task, back, done, busy, setBusy }: Props) {
  const { member, checking, recheck } = useDesk();
  const kind = task.kind,
    v = task.kind === 'book' ? undefined : task.visit;
  const booking = kind === 'book',
    choosing = booking || kind === 'move';
  const opening = task.kind === 'book' ? task.opening : undefined;
  const [patient, pick] = useState<Member | undefined>(
    task.kind === 'book' ? task.patient : task.visit.patient,
  );
  const [query, search] = useState('');
  const [date, setDate] = useState(
    opening
      ? localDay(new Date(opening.startsAt))
      : v && kind === 'move' && Date.parse(v.startsAt) > Date.now()
        ? localDay(new Date(v.startsAt))
        : task.kind === 'book' && task.date
          ? task.date
          : localDay(),
  );
  const { data, error } = useRead('day', date, choosing);
  const [slot, selectSlot] = useState(opening?.id ?? '');
  const [preferred, prefer] = useState('');
  const [clinician, setClinician] = useState(opening?.doctorId ?? '');
  const [reason, selectReason] = useState('');
  const [verified, verify] = useState(false);
  const [problem, report] = useState('');
  const lock = useRef(false);
  const services = data?.catalogue.services ?? [];
  const options = services.flatMap((s) => s.options);
  const option = booking
    ? (options.find((o) => o.id === preferred) ??
      options.find((o) => opening?.optionIds.includes(o.id)) ??
      options[0])
    : options.find((o) => o.id === v?.terms?.optionId);
  const service = services.find((s) => s.options.some((o) => o.id === option?.id));
  const eligible =
    data?.openings.filter(
      (o) =>
        option &&
        o.optionIds.includes(option.id) &&
        (!v || v.doctor.id === o.doctorId) &&
        (!clinician || clinician === o.doctorId) &&
        !data.visits.some(
          (a) =>
            a.patient.id === patient?.id &&
            a.status !== 'cancelled' &&
            a.startsAt === o.startsAt,
        ),
    ) ?? [];
  const selected = eligible.find((o) => o.id === slot);
  const doc = data?.doctors.find((d) => d.id === selected?.doctorId);
  const explain =
    task.kind === 'retry'
      ? task.message.email === 'uncertain'
        ? 'Check the capture receipt only. An unconfirmed email will never be sent again.'
        : 'Retry the pending copy only if the visit, timing and patient preferences still allow it.'
      : guidance[kind];
  const [title, confirm, result] = labels[kind];
  const ready =
    !!patient &&
    (!choosing || !!selected) &&
    verified &&
    (!reasons[kind] || !!reason) &&
    !busy &&
    !checking &&
    !problem;
  const clear = () => {
    selectSlot('');
    verify(false);
  };
  async function submit() {
    if (!ready || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const code = await save(
        member.clinic,
        task,
        reason,
        patient && selected && option
          ? {
              patientId: patient.id,
              slotId: selected.id,
              optionId: option.id,
              quote: option.quote,
            }
          : undefined,
        selected?.id,
      );
      if (code === 204) {
        done(
          result + ' · ' + patient!.name + (selected ? ' · ' + stamp(selected.startsAt) : ''),
        );
        return;
      }
      report(
        kind === 'retry'
          ? 'Delivery could not be confirmed. Reload the message status before trying again.'
          : code === 409 || code === 404
            ? 'This record or opening has changed. Reload to review the current details.'
            : 'Could not complete this request. Check the current state before retrying.',
      );
    } catch (e) {
      if (e instanceof SessionChanged) recheck();
      report('Could not confirm the result. Reload before trying again.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className={choosing ? 'editor' : 'editor single'}>
      <Button className="back" variant="ghost" disabled={busy} onClick={back}>
        <ArrowLeft size={16} />
        Back
      </Button>
      <fieldset disabled={busy || checking}>
        <div className={choosing ? 'edit' : ''}>
          {choosing && (
            <div className="booking">
              <Heading title={title} sub="Sydney time · 30 minutes" />
              {patient ? (
                <div className="between held">
                  <Person p={patient} />
                  {booking && (
                    <Button
                      variant="ghost"
                      onClick={() => {
                        pick(undefined);
                        verify(false);
                      }}
                    >
                      Change patient
                    </Button>
                  )}
                </div>
              ) : (
                <div className="lookup-patient">
                  <h3>Choose patient</h3>
                  <Find value={query} onChange={search} />
                  <PatientList
                    value={query}
                    pick={(p) => {
                      pick(p);
                      verify(false);
                    }}
                  />
                </div>
              )}
              {v && (
                <div className="held">
                  <b>Current visit · {stamp(v.startsAt)}</b>
                  <VisitTerms terms={v.terms ?? undefined} />
                  {v.followFrom &&
                    v.followTo &&
                    selected &&
                    outside({ from: v.followFrom, to: v.followTo }, selected.startsAt) && (
                      <Alert tone="warning">
                        Outside the recommended dates. Confirm the change with the patient.
                      </Alert>
                    )}
                </div>
              )}
              {data && booking && option && (
                <>
                  <BookingOptions
                    services={services}
                    selected={option}
                    select={(id) => {
                      prefer(id);
                      clear();
                    }}
                    disabled={busy}
                  />
                  <div className="pair">
                    {option.mode === 'in_person' && (
                      <SelectField
                        label="Location"
                        value={option.id}
                        onChange={(e) => {
                          prefer(e.target.value);
                          clear();
                        }}
                      >
                        {service?.options.map(
                          (o) =>
                            o.mode === 'in_person' && (
                              <option key={o.id} value={o.id}>
                                {o.location.name}
                              </option>
                            ),
                        )}
                      </SelectField>
                    )}
                    <SelectField
                      label="Clinician"
                      value={clinician}
                      onChange={(e) => {
                        setClinician(e.target.value);
                        clear();
                      }}
                    >
                      <option value="">Any clinician</option>
                      {data.doctors.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </SelectField>
                  </div>
                </>
              )}
              <Week
                date={date}
                future
                onChange={(d) => {
                  setDate(d);
                  clear();
                }}
              />
              {!data ? (
                <State error={error} />
              ) : (
                <>
                  {slot && !selected && (
                    <Alert tone="warning">
                      That time is unavailable. Choose a different opening.
                    </Alert>
                  )}
                  {eligible.length ? (
                    <div className="times">
                      {eligible.map((o) => (
                        <button
                          key={o.id}
                          aria-pressed={slot === o.id}
                          onClick={() => {
                            selectSlot(o.id);
                            verify(false);
                          }}
                        >
                          <b>{time(o.startsAt)}</b>
                          <small>{data.doctors.find((d) => d.id === o.doctorId)?.name}</small>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <Empty>
                      No matching openings on this day. Try another date
                      {booking ? ' or clinician' : ''}.
                    </Empty>
                  )}
                </>
              )}
            </div>
          )}
          <Card className="confirm">
            <h2 className="cf-heading">
              {choosing ? (booking ? 'Booking summary' : 'Review changes') : title}
            </h2>
            {patient ? <Person p={patient} /> : <p>Select a patient to continue.</p>}
            <div className="stack">
              {v && (
                <>
                  <b>
                    {kind === 'move' ? 'From ' : ''}
                    {stamp(v.startsAt)}
                  </b>
                  <VisitTerms terms={v.terms ?? undefined} />
                  <Doctor d={v.doctor} />
                </>
              )}
              {choosing && (
                <b>
                  {selected
                    ? (booking ? '' : 'To ') + stamp(selected.startsAt)
                    : 'Choose an available time'}
                </b>
              )}
              {booking && option && (
                <>
                  {doc && <Doctor d={doc} />}
                  <div>
                    {service?.name} ·{' '}
                    {option.mode === 'in_person'
                      ? 'In person'
                      : option.mode === 'video'
                        ? 'Video'
                        : 'Phone'}
                  </div>
                  {option.mode === 'in_person' && (
                    <div>
                      <MapPin size={16} />
                      {option.location.name} · {option.location.address}
                    </div>
                  )}
                  <b>{fee(service!.feeCents)}</b>
                </>
              )}
              {v?.invoice && (
                <b>
                  {fee(v.invoice.cents)} · {v.invoice.status}
                </b>
              )}
            </div>
            {explain && (
              <Alert tone={kind === 'refund' || kind === 'cancel' ? 'warning' : 'neutral'}>
                {explain}
              </Alert>
            )}
            {reasons[kind] && (
              <SelectField
                label="Reason"
                value={reason}
                onChange={(e) => selectReason(e.target.value)}
              >
                <option value="">Select a reason</option>
                {reasons[kind]!.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </SelectField>
            )}
            <label className="verify">
              <input
                type="checkbox"
                checked={verified}
                disabled={!patient || (choosing && !selected)}
                onChange={(e) => verify(e.target.checked)}
              />
              {v?.invoice
                ? 'I checked the patient and invoice.'
                : 'I verified the patient’s identity.'}
            </label>
            {problem ? (
              <>
                <Alert tone="danger">{problem}</Alert>
                <Button
                  onClick={() => done('Reloaded the workspace. Check the current status.')}
                >
                  Reload workspace
                </Button>
              </>
            ) : (
              <Button
                variant={kind === 'cancel' || kind === 'refund' ? 'danger' : 'primary'}
                disabled={!ready}
                onClick={() => void submit()}
              >
                <Check size={18} />
                {busy ? 'Please wait…' : confirm}
              </Button>
            )}
            <Button variant="ghost" onClick={back}>
              {kind === 'move' || kind === 'cancel' ? 'Keep original visit' : 'Go back'}
            </Button>
          </Card>
        </div>
      </fieldset>
    </div>
  );
}
