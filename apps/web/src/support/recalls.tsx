import { DeskWaitlist } from './waitlist';
import { Link } from 'react-router';
import { useState, type ReactNode } from 'react';
import { Button, Dialog } from '@careflow/ui';
import { PhoneCall } from 'lucide-react';
import { useDesk, localDay, dateLabel } from './desk';
import { Heading, Book } from './shared';
import { BookReturn } from '../portal-core/follow-up-booking';
import {
  FollowUpBoard,
  DeclineReason,
  addDay,
  dayKey,
  useFollowUps,
  type Plans,
  type Plan,
} from '../portal-core/follow-ups';

function Contact({ plans, p }: { plans: Plans; p: Plan }) {
  const [open, show] = useState(false);
  const [outcome, set] = useState<'callback' | 'unreachable' | 'decline' | 'review'>(
    'unreachable',
  );
  const [reason, choose] = useState<'elsewhere' | 'unneeded'>();
  const [callback, date] = useState(addDay(dayKey(), 1));
  const retry = outcome === 'callback' || outcome === 'unreachable';
  return (
    <Dialog
      open={open}
      onOpenChange={show}
      trigger={
        <Button disabled={plans.busy} variant="secondary">
          <PhoneCall size={17} />
          Log contact
        </Button>
      }
      title="Log contact"
      description={p.patient + ' · Record the result of a call. No message will be sent.'}
    >
      <label className="fu-field">
        Outcome
        <select value={outcome} onChange={(e) => set(e.target.value as typeof outcome)}>
          <option value="unreachable">Unable to reach</option>
          <option value="callback">Call back later</option>
          <option value="review">Needs clinician review</option>
          <option value="decline">Patient declined</option>
        </select>
      </label>
      {retry ? (
        <label className="fu-field">
          Next contact date
          <input
            type="date"
            value={callback}
            min={addDay(dayKey(), 1)}
            onChange={(e) => date(e.target.value)}
          />
        </label>
      ) : outcome === 'decline' ? (
        <>
          <p>Only record an explicit decline. This will stop reminders.</p>
          <DeclineReason value={reason} change={choose} />
        </>
      ) : (
        <p>{p.doctor} will see this request in Follow-ups.</p>
      )}
      <Button
        variant={outcome === 'decline' ? 'danger' : 'primary'}
        disabled={plans.busy || (retry && callback <= dayKey())}
        onClick={() => {
          show(false);
          void plans.update(
            p,
            {
              action: outcome,
              reason: outcome === 'decline' ? reason : undefined,
              callback: retry ? callback : undefined,
            },
            outcome === 'decline' ? 'Decline recorded. Reminders stopped.' : 'Contact saved.',
          );
        }}
      >
        {outcome === 'decline' ? 'Record decline' : 'Save contact'}
      </Button>
    </Dialog>
  );
}
export function Today({ children }: { children: ReactNode }) {
  const { member, checking, recheck, refresh } = useDesk();
  const plans = useFollowUps(member, checking, recheck);
  const [queue, change] = useState<'visits' | 'recalls' | 'waitlist'>('visits');
  return (
    <>
      <Heading title="Today’s queue" sub={dateLabel(localDay()) + ' · Sydney time'}>
        <Book />
      </Heading>
      <div className="fu-tabs">
        <button aria-pressed={queue === 'visits'} onClick={() => change('visits')}>
          Visits
        </button>
        <button aria-pressed={queue === 'recalls'} onClick={() => change('recalls')}>
          Follow-ups ({plans.rows.filter((p) => !p.callback || p.callback <= dayKey()).length})
        </button>
        {member.waitlist && (
          <button aria-pressed={queue === 'waitlist'} onClick={() => change('waitlist')}>
            Waitlist
          </button>
        )}
      </div>
      {member.role === 'admin' && member.waitlist && (
        <div className="exception-link">
          <Link
            className="practice-link"
            to={'/support?clinic=' + member.clinic + '&view=practice'}
          >
            Payment exceptions · All months
          </Link>
        </div>
      )}
      {queue === 'waitlist' ? (
        <DeskWaitlist />
      ) : queue === 'recalls' ? (
        <FollowUpBoard
          plans={plans}
          actions={(p) => (
            <div className="fu-line">
              <BookReturn plans={plans} p={p} updated={refresh} />
              <Contact plans={plans} p={p} />
            </div>
          )}
        />
      ) : (
        children
      )}
    </>
  );
}
