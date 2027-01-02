import { useState, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Alert, Button, Skeleton } from '@careflow/ui';
import { createApiClient } from '@careflow/api-client';
import type { Session } from '../portal-core/identity';
import { RefreshCw } from 'lucide-react';

const api = createApiClient('support');
const dollars = (n: number) =>
  (n / 100).toLocaleString('en-AU', { style: 'currency', currency: 'AUD' });
type Props = { member: Session; checking: boolean; recheck: () => void };
export function Practice({ member, checking, recheck }: Props) {
  const [month, choose] = useState('');
  const [busy, lock] = useState(false),
    [error, fail] = useState(''),
    [success, done] = useState('');
  const [confirm, review] = useState('');
  const writing = useRef(false);
  const header = { 'x-clinic': member.clinic, 'x-careflow-portal': 'support' as const };
  const client = useQueryClient();
  const key = ['support', 'practice', member.clinic, member.id];
  const board = useQuery({
    queryKey: [...key, month],
    gcTime: 0,
    retry: false,
    enabled: !checking,
    refetchInterval: 30000,
    queryFn: async ({ signal }) => {
      const { response, data } = await api.GET('/support/practice', {
        params: { header, query: month ? { month } : {} },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      });
      if ([401, 403].includes(response.status)) recheck();
      if (!response.ok || !data) throw Error();
      return data;
    },
  });
  const refresh = () => client.invalidateQueries({ queryKey: key });
  async function change(action: () => Promise<{ response: Response }>, message: string) {
    if (writing.current) return;
    writing.current = true;
    fail('');
    done('');
    lock(true);
    try {
      const { response } = await action();
      if ([401, 403].includes(response.status)) recheck();
      if (!response.ok) throw Error();
      done(message);
      review('');
    } catch {
      fail('Unable to confirm the change. Refresh the practice and check the latest status.');
    } finally {
      await refresh();
      writing.current = false;
      lock(false);
    }
  }
  if (board.isError)
    return (
      <Alert tone="danger">
        Practice unavailable. <Button onClick={() => void refresh()}>Try again</Button>
      </Alert>
    );
  if (checking || !board.data) return <Skeleton variant="section" label="Loading practice" />;
  const { report: r, services, reviews } = board.data;
  return (
    <section className="care-inbox practice-board">
      <div className="care-line">
        <h1 className="cf-title">Practice management</h1>
        <Link
          className="practice-link"
          to={'/support?clinic=' + member.clinic + '&view=access'}
        >
          Team access
        </Link>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {success && <Alert tone="success">{success}</Alert>}
      <section className="care-stack">
        <h2>Payment exceptions ({reviews.length})</h2>
        <p>Open Stripe Sandbox reviews from all months. Simulated payments stay in Billing.</p>
        {!reviews.length && <p>No provider refunds to review.</p>}
        {reviews.map((row) => (
          <div className="care-entry" key={row.visit}>
            <div className="care-line">
              <strong>
                {row.patient} · {dollars(row.cents)}
              </strong>
              <span>{row.state}</span>
            </div>
            <small>
              {new Date(row.date).toLocaleDateString('en-AU', { timeZone: 'Australia/Sydney' })}{' '}
              · {row.reason}
            </small>
            {row.state === 'exception' && (
              <Alert tone="warning">
                Provider confirmation missing. Check the test payment and permissions before
                retrying.
              </Alert>
            )}
            {['exception', 'review'].includes(row.state) &&
              (confirm === row.visit ? (
                <div className="care-stack">
                  <p>
                    Submit a full test refund of {dollars(row.cents)}? Reconciliation requires
                    provider confirmation.
                  </p>
                  <div className="care-inline">
                    <Button
                      disabled={busy}
                      variant="danger"
                      onClick={() =>
                        void change(
                          () =>
                            api.POST('/support/practice/refund/{id}', {
                              params: { header, path: { id: row.visit } },
                              body: { retry: row.state === 'exception' },
                              signal: AbortSignal.timeout(12000),
                            }),
                          'Request queued. Check back for the provider result.',
                        )
                      }
                    >
                      Confirm refund
                    </Button>
                    <Button variant="ghost" disabled={busy} onClick={() => review('')}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button disabled={busy} variant="secondary" onClick={() => review(row.visit)}>
                  {row.state === 'exception' ? 'Retry reconciliation' : 'Review refund'}
                </Button>
              ))}
          </div>
        ))}
      </section>
      <section className="care-stack">
        <div className="care-line">
          <h2>Clinic performance</h2>
          <div className="care-inline">
            <input
              type="month"
              aria-label="Reporting month"
              min="2000-01"
              max="2099-12"
              value={r.month}
              onChange={(e) => {
                if (e.target.validity.valid) choose(e.target.value);
              }}
            />
            <Button
              size="icon"
              variant="ghost"
              aria-label="Refresh report"
              onClick={() => void refresh()}
            >
              <RefreshCw size={18} />
            </Button>
          </div>
        </div>
        <p>By visit date in Sydney. Amounts reflect current invoice status in AUD.</p>
        <dl className="care-totals">
          {[
            ['Completed visits', r.attended],
            ['Booked slots', r.booked + ' / ' + r.slots],
            ['Cancellations', r.cancelled],
            ['Net collected', dollars(r.collected)],
            ['Outstanding', dollars(r.outstanding)],
            ['Refunded', dollars(r.refunded)],
          ].map(([name, n]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{n}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="care-stack">
        <h2>Services and fees</h2>
        <p>Changes apply to new quotes. Existing bookings keep their agreed fee.</p>
        {services.map((s) => (
          <form
            className="care-service"
            key={s.id + ':' + s.revision}
            onSubmit={(e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              const name = String(fields.get('name')).trim(),
                cents = Math.round(Number(fields.get('fee')) * 100);
              if (name === s.name && cents === s.cents) return;
              void change(
                () =>
                  api.POST('/support/practice/service', {
                    params: { header },
                    body: { ...s, name, cents },
                    signal: AbortSignal.timeout(12000),
                  }),
                'Service updated for future bookings.',
              );
            }}
          >
            <label>
              Service name
              <input name="name" required minLength={2} maxLength={75} defaultValue={s.name} />
            </label>
            <label>
              Fee (AUD)
              <input
                type="number"
                name="fee"
                min="0.50"
                step="0.01"
                max="10000"
                required
                defaultValue={(s.cents / 100).toFixed(2)}
              />
            </label>
            <Button type="submit" disabled={busy}>
              Save service
            </Button>
          </form>
        ))}
      </section>
    </section>
  );
}
