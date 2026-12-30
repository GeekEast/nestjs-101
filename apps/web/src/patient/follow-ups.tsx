import { useState } from 'react';
import { Alert, Button, Dialog } from '@careflow/ui';
import { CalendarCheck } from 'lucide-react';
import { BookingHelp, BookReturn } from '../portal-core/follow-up-booking';
import {
  type Plans,
  type Plan,
  ReturnDates,
  Feedback,
  DeclineReason,
  outside,
  dayKey,
  stamp,
} from '../portal-core/follow-ups';
function Decline({ p, plans }: { p: Plan; plans: Plans }) {
  const [reason, choose] = useState<'elsewhere' | 'unneeded'>();
  return (
    <Dialog
      trigger={
        <Button disabled={plans.busy} variant="ghost">
          Decline follow-up
        </Button>
      }
      title="Decline this follow-up?"
      description="Reminders will stop. Your clinician can see this decision. Your previous visit will stay in your history."
      confirm="Decline follow-up"
      cancel="Keep follow-up"
      destructive
      onConfirm={() =>
        void plans.update(
          p,
          { action: 'decline', reason },
          'Follow-up declined. Reminders stopped.',
        )
      }
    >
      <ReturnDates plan={p} />
      <DeclineReason value={reason} change={choose} />
    </Dialog>
  );
}
export function PatientPlans({ plans, updated }: { plans: Plans; updated: () => void }) {
  if (!plans.rows.length && !plans.message && !plans.error && !plans.failed) return null;
  return (
    <section className="fu fu-patient" aria-label="Follow-ups">
      <Feedback plans={plans} />
      {plans.rows.map((p) => (
        <article className="fu-card" key={p.source + ':' + p.revision}>
          <div className="fu-between">
            <h2 className="cf-heading">
              {p.booking ? 'Upcoming follow-up' : 'Follow-up with ' + p.doctor}
            </h2>
            <span className="fu-tag" data-warn={!p.booking && p.to < dayKey()}>
              {p.booking
                ? 'Booked'
                : p.help
                  ? 'Help requested'
                  : p.to < dayKey()
                    ? 'Past suggested dates'
                    : 'To book'}
            </span>
          </div>
          {p.startsAt ? (
            <>
              <div className="fu-dates">
                <CalendarCheck size={18} />
                <b>
                  {stamp(p.startsAt)} · {p.bookedWith}
                </b>
              </div>
              {outside(p, p.startsAt) && (
                <Alert tone="warning">This visit is outside the suggested dates.</Alert>
              )}
            </>
          ) : (
            <>
              <p>
                {p.service}
                {p.anyDoctor && ' · Any eligible clinician'}
              </p>
              <div>
                <small>Recommended dates</small>
                <ReturnDates plan={p} />
              </div>
              {p.instructions && <p>{p.instructions}</p>}
              <div className="fu-line">
                <BookReturn plans={plans} p={p} updated={updated} />
                <BookingHelp plans={plans} p={p} />
                <Decline plans={plans} p={p} />
              </div>
            </>
          )}
        </article>
      ))}
    </section>
  );
}
