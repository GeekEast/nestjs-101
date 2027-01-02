import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Button, Dialog, SelectField } from '@careflow/ui';
import { BellRing, CalendarClock } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { type Option, type Service, fee, titles, VisitTerms } from '../booking';
import { stamp, replyBy, labelDay } from '../portal-core/follow-ups';
import type { Session } from '../portal-core/identity';
import './waitlist.css';

const api = createApiClient('patient');
type Props = { member: Session; checking: boolean; recheck: () => void };
const key = (member: Session) => ['waitlist', member.clinic, member.id];
const header = (member: Session) => ({ 'x-clinic': member.clinic });
const periods = { any: 'Any time', morning: 'Before noon', afternoon: 'From noon' };
function useList({ member, checking, recheck }: Props, watch = false) {
  return useQuery({
    queryKey: key(member),
    enabled: !checking && !!member.waitlist,
    gcTime: 0,
    retry: false,
    refetchInterval: watch ? 15000 : false,
    queryFn: async ({ signal }) => {
      const { response, data } = await api.GET('/waitlist', {
        params: { header: header(member) },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      if ([401, 403].includes(response.status)) recheck();
      if (!response.ok || !data) throw Error();
      return data.entries[0] ?? null;
    },
  });
}

function useDecision({ member, recheck }: Props) {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (action: () => Promise<{ response: Response }>) => {
      const { response } = await action();
      if ([401, 403].includes(response.status)) recheck();
      if (!response.ok) throw Error();
    },
    onSettled: () => client.invalidateQueries({ queryKey: key(member) }),
  });
}

export function JoinList(
  props: Props & { option: Option; service: Service; doctor?: { id: string; name: string } },
) {
  const { member, option, service, doctor } = props;
  const [open, show] = useState(false);
  const [days, setDays] = useState<7 | 14 | 28>(14);
  const [period, select] = useState<keyof typeof periods>('any');
  const list = useList(props),
    save = useDecision(props);
  if (!member.waitlist || list.isError || list.data !== null) return null;
  return (
    <div className="cancellation-link">
      <Dialog
        open={open}
        onOpenChange={show}
        title="Join the waitlist"
        description="We’ll hold a matching cancellation for up to 10 minutes. Check this portal for offers. Your existing visits won’t change."
        trigger={
          <Button variant="ghost" disabled={props.checking}>
            <CalendarClock size={17} aria-hidden />
            Join waitlist
          </Button>
        }
      >
        <div className="cancellation-form">
          <div>
            <strong>{service.name}</strong> · {titles[option.mode]} · {fee(service.feeCents)}
            {option.mode === 'in_person' && (
              <div>
                {option.location.name} · {option.location.address}
              </div>
            )}
            <div>{doctor?.name ?? 'Any available clinician'}</div>
          </div>
          <SelectField
            label="Time of day (Sydney)"
            value={period}
            onChange={(e) => select(e.target.value as typeof period)}
          >
            {Object.entries(periods).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Look for openings"
            value={days}
            onChange={(e) => setDays(Number(e.target.value) as typeof days)}
          >
            {[7, 14, 28].map((n) => (
              <option key={n} value={n}>
                Next {n} days, including today
              </option>
            ))}
          </SelectField>
          {save.isError && (
            <Alert tone="warning">
              Could not confirm your request. Check the waitlist before trying again.
            </Alert>
          )}
          <Button
            disabled={props.checking || save.isPending}
            onClick={() =>
              save.mutate(
                () =>
                  api.POST('/waitlist', {
                    params: { header: header(member) },
                    body: { days, period, optionId: option.id, doctorId: doctor?.id },
                    signal: AbortSignal.timeout(12000),
                  }),
                { onSuccess: () => show(false) },
              )
            }
          >
            Confirm preferences
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

type Entry = components['schemas']['WaitlistEntry'];
function Review({
  entry,
  disabled,
  failed,
  onAccept,
  onLeave,
}: {
  entry: Entry;
  disabled: boolean;
  failed: boolean;
  onAccept: () => void;
  onLeave: () => void;
}) {
  const offered = entry.state === 'offered';
  return (
    <Dialog
      trigger={
        <Button variant={offered ? 'primary' : 'secondary'} disabled={disabled}>
          {offered ? 'Review offer' : 'Manage waitlist'}
        </Button>
      }
      title={offered ? 'Confirm this time?' : 'Your waitlist request'}
      description={
        offered
          ? 'This books an additional visit. No existing appointment will be moved or cancelled.'
          : 'Check this portal for offers. A matching time is held for up to 10 minutes. Leave and rejoin to change preferences.'
      }
    >
      <div className="cancellation-form">
        {failed && (
          <Alert tone="warning">
            Could not confirm this change. Check your current visits and the latest offer before
            retrying.
          </Alert>
        )}
        {entry.terms ? (
          <VisitTerms terms={entry.terms} />
        ) : (
          <Alert tone="warning">This option is no longer available.</Alert>
        )}
        <div>
          <strong>{entry.doctor ?? 'Any available clinician'}</strong>
          {entry.startsAt ? (
            <div>{stamp(entry.startsAt)} · Sydney</div>
          ) : (
            <div>
              {periods[entry.period]} · Sydney · through {labelDay(entry.through)}
            </div>
          )}
        </div>
        {offered && entry.deadline && (
          <div>
            Confirm by <strong>{replyBy(entry.deadline)}</strong> Sydney time.
          </div>
        )}
        {offered && entry.terms && entry.quote && (
          <Button disabled={disabled} onClick={onAccept}>
            Confirm visit · {fee(entry.terms.cents)}
          </Button>
        )}
        <Dialog
          destructive
          title={offered ? 'Decline this time?' : 'Leave the waitlist?'}
          description="This ends your request. Your current appointments will stay booked."
          confirm={offered ? 'Yes, decline' : 'Yes, leave'}
          cancel="Keep my request"
          onConfirm={onLeave}
          trigger={
            <Button variant="ghost" disabled={disabled}>
              {offered ? 'Decline offer' : 'Leave waitlist'}
            </Button>
          }
        >
          <strong>{entry.terms?.serviceName}</strong>
        </Dialog>
      </div>
    </Dialog>
  );
}
export function WaitlistNotice(props: Props & { booking: boolean }) {
  const { member, checking, booking } = props;
  const nav = useNavigate();
  const list = useList(props, true),
    action = useDecision(props);
  const item = list.data;
  const [message, set] = useState('');
  const [now, clock] = useState(Date.now);
  const deadline = item?.deadline;
  useEffect(() => {
    if (!deadline) return;
    const id = setInterval(() => clock(Date.now()), 1000);
    return () => clearInterval(id);
  }, [deadline]);
  const root = '/patient?clinic=' + member.clinic + '&view=';
  if (!member.waitlist || checking) return null;
  if (list.isError)
    return booking ? (
      <div className="cancellation-note">
        <Alert tone="warning">
          Waitlist unavailable. <button onClick={() => void list.refetch()}>Retry</button>
        </Alert>
      </div>
    ) : null;
  if (!item)
    return message && booking ? (
      <div className="cancellation-note" role="status">
        {message}
        <Button variant="ghost" onClick={() => set('')}>
          Dismiss
        </Button>
      </div>
    ) : null;
  const { id, slotId, quote, optionId, state } = item;
  const offered = state === 'offered';
  if (!offered && !booking) return null;
  const expired = !!deadline && Date.parse(deadline) <= now;
  const params = { header: header(member), path: { id } };
  const failed = () =>
    set('Check your latest visits and waitlist. The offer or price may have changed.');
  return (
    <aside className="cancellation-note" aria-label="Waitlist" data-offer={offered}>
      <BellRing size={20} aria-hidden />
      <div role="status">
        <strong>
          {expired
            ? 'Offer expired'
            : offered
              ? 'A time has opened up'
              : 'You’re on the waitlist'}
        </strong>
        <p>
          {offered && item.startsAt && deadline
            ? stamp(item.startsAt) +
              ' · ' +
              item.doctor +
              (expired ? '' : ' · Reply by ' + replyBy(deadline)) +
              ' · Sydney'
            : (item.terms?.serviceName ?? 'Option unavailable') +
              ' · ' +
              periods[item.period] +
              ' · Through ' +
              labelDay(item.through)}
        </p>
        {action.isError && <p>{message}</p>}
      </div>
      {!expired &&
        (booking ? (
          <Review
            key={id + state + quote}
            entry={item}
            disabled={action.isPending}
            failed={action.isError}
            onAccept={() => {
              if (slotId && quote)
                action.mutate(
                  () =>
                    api.POST('/waitlist/{id}/accept', {
                      params: {
                        ...params,
                        header: {
                          ...params.header,
                          'idempotency-key': 'waitlist-' + id + '-' + quote,
                        },
                      },
                      body: { slotId, optionId, quote },
                      signal: AbortSignal.timeout(12000),
                    }),
                  {
                    onSuccess: () => {
                      set('Waitlist appointment booked.');
                      nav(root + 'visits', { state: { bookingKey: id } });
                    },
                    onError: failed,
                  },
                );
            }}
            onLeave={() =>
              action.mutate(
                () =>
                  api.POST('/waitlist/{id}/leave', {
                    params,
                    body: { state },
                    signal: AbortSignal.timeout(12000),
                  }),
                {
                  onSuccess: () =>
                    set(offered ? 'Offer declined.' : 'You’ve left the waitlist.'),
                  onError: failed,
                },
              )
            }
          />
        ) : (
          <Link className="room-link" to={root + 'visits'}>
            Review offer
          </Link>
        ))}
    </aside>
  );
}
