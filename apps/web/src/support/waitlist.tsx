import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Button, Dialog, Skeleton } from '@careflow/ui';
import { RefreshCw } from 'lucide-react';
import { useDesk } from './desk';
import { stamp, replyBy, labelDay } from '../portal-core/follow-ups';
import { titles } from '../booking';

const api = createApiClient('support');
export function DeskWaitlist() {
  const { member, checking, recheck, refresh } = useDesk();
  const [offset, setOffset] = useState(0);
  const header = { 'x-clinic': member.clinic, 'x-careflow-portal': 'support' as const };
  const key = ['support', 'waitlist', member.clinic, member.id];
  const client = useQueryClient();
  const queue = useQuery({
    queryKey: [...key, offset],
    gcTime: 0,
    enabled: !checking,
    refetchInterval: 15000,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, response } = await api.GET('/support/waitlist', {
        params: { header, query: { limit: 20, offset } },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      if ([401, 403].includes(response.status)) recheck();
      if (!response.ok || !data) throw Error();
      return data;
    },
  });
  const remove = useMutation({
    mutationFn: async ({ id, state }: components['schemas']['WaitlistEntry']) => {
      const { response } = await api.POST('/support/waitlist/{id}/remove', {
        params: { header, path: { id } },
        body: { state },
        signal: AbortSignal.timeout(10000),
      });
      if ([401, 403].includes(response.status)) recheck();
      if (!response.ok) throw Error();
    },
    onSettled: async () => {
      refresh();
      await client.invalidateQueries({ queryKey: key });
    },
  });
  if (queue.isError)
    return (
      <Alert tone="warning">
        Waitlist unavailable. <Button onClick={() => void queue.refetch()}>Retry</Button>
      </Alert>
    );
  if (checking || !queue.data) return <Skeleton label="Loading waitlist" />;
  const { entries, waiting, offered, accepted, invited, expired } = queue.data;
  return (
    <section className="desk-waitlist" aria-label="Cancellation waitlist">
      <div className="fu-between">
        <h2 className="cf-heading">
          {waiting} waiting · {offered} held
        </h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Refresh waitlist"
          onClick={() => void queue.refetch()}
        >
          <RefreshCw size={18} />
        </Button>
      </div>
      <p>
        Last 7 days · {invited} offers · {accepted} booked · {expired} expired
      </p>
      {remove.isError && (
        <Alert tone="warning">Could not confirm removal. Check the latest queue.</Alert>
      )}
      {remove.isSuccess && <p role="status">Request removed. Existing visits are unchanged.</p>}
      {!entries.length && <p>No requests on this page.</p>}
      {entries.map((item) => (
        <article key={item.id + item.state} className="fu-between">
          <div>
            <strong>{item.patient}</strong> ·{' '}
            {item.terms
              ? item.terms.serviceName + ' · ' + titles[item.terms.mode]
              : 'Option unavailable'}
            {item.terms?.location && ' · ' + item.terms.location.name}
            <p>
              {item.doctor ?? 'Any clinician'} ·{' '}
              {item.period === 'any'
                ? 'Any time'
                : item.period === 'morning'
                  ? 'Before noon'
                  : 'From noon'}{' '}
              · Through {labelDay(item.through)}
            </p>
            {item.deadline && item.startsAt && (
              <strong className="held-until">
                Held for {stamp(item.startsAt)} · Reply by {replyBy(item.deadline)} Sydney time
              </strong>
            )}
          </div>
          <Dialog
            destructive
            title="Remove this request?"
            description="Only remove at the patient’s request. Any held time will be released. Current visits will stay booked."
            trigger={
              <Button variant="secondary" disabled={remove.isPending}>
                Remove
              </Button>
            }
            confirm="Remove request"
            cancel="Keep request"
            onConfirm={() => remove.mutate(item)}
          >
            <strong>
              {item.patient} · {item.terms?.serviceName}
            </strong>
          </Dialog>
        </article>
      ))}
      {(offset > 0 || waiting + offered > 20) && (
        <div className="fu-between">
          <Button disabled={offset === 0} onClick={() => setOffset(offset - 20)}>
            Previous
          </Button>
          <Button
            disabled={offset + 20 >= waiting + offered}
            onClick={() => setOffset(offset + 20)}
          >
            Next
          </Button>
        </div>
      )}
    </section>
  );
}
