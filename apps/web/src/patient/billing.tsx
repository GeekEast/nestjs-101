import { useEffect, useRef, useState } from 'react';
import { createApiClient, type components } from '@careflow/api-client';
import { Alert, Badge, Button, Dialog, Skeleton } from '@careflow/ui';
import { RefreshCw } from 'lucide-react';
import { PatientHeading, PatientTools } from '../portal-core/patient-heading';
import { type Session } from '../portal-core/identity';
import './billing.css';

const api = createApiClient('patient');
type Invoice = components['schemas']['PatientInvoice'];
type Notice = { tone: 'success' | 'warning'; text: string };
const size = 8;
const price = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const visitDate = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Australia/Sydney',
});

function valid(row: Invoice) {
  return (
    (!row.checkout || ['stripe-sandbox', 'unavailable'].includes(row.checkout)) &&
    row.appointmentId &&
    row.clinician &&
    Number.isFinite(Date.parse(row.startsAt)) &&
    Number.isSafeInteger(row.cents) &&
    row.cents > 0 &&
    (row.status === 'pending'
      ? row.channel === null
      : ['paid', 'refunded'].includes(row.status) &&
        (row.channel === 'card' || row.channel === 'medicare'))
  );
}

type Access = { member: Session; recheck: () => void };
export function Billing({ member, checking, recheck }: Access & { checking: boolean }) {
  return (
    <main className="billing">
      {checking ? (
        <Skeleton label="Loading invoices" />
      ) : (
        <Invoices member={member} recheck={recheck} />
      )}
    </main>
  );
}

function Invoices({ member, recheck }: Access) {
  const [rows, setRows] = useState<Invoice[]>();
  const [error, setError] = useState(false);
  const [page, setPage] = useState(0);
  const [reload, setReload] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState<'stripe' | 'demo'>();
  const payment = useRef<AbortController | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => payment.current?.abort(), []);
  useEffect(() => {
    const ctrl = new AbortController();
    api
      .GET('/invoices', {
        params: {
          header: { 'x-clinic': member.clinic },
          query: { limit: size + 1, offset: size * page },
        },
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
      })
      .then(({ response, data }) => {
        if (ctrl.signal.aborted) return;
        if ([401, 403].includes(response.status)) return recheck();
        if (!response.ok || !Array.isArray(data) || !data.every(valid))
          throw Error('Invalid invoice list');
        setRows(data);
        setRefreshing(false);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setRefreshing(false);
          setRows(undefined);
          setError(true);
        }
      });
    return () => ctrl.abort();
  }, [member.clinic, page, reload, recheck]);

  // Read local status while Dev reconciles. Never replay the payment POST.
  const pending = rows
    ?.slice(0, size)
    .some((row) => row.inCheckout && row.checkout === 'stripe-sandbox');
  useEffect(() => {
    if (!pending || saving || reviewing || error) return;
    const timer = setTimeout(() => setReload((n) => n + 1), 5000);
    return () => clearTimeout(timer);
  }, [pending, rows, saving, reviewing, error]);

  function refresh(next = page, message?: Notice) {
    setNotice(message);
    if (next === page && rows && !message) setRefreshing(true);
    else setRows(undefined);
    setError(false);
    setPage(next);
    setReload((n) => n + 1);
    if (next !== page || message || !rows) title.current?.focus();
  }

  async function pay(row: Invoice) {
    if (payment.current || refreshing) return;
    const ctrl = new AbortController();
    payment.current = ctrl;
    setNotice(undefined);
    setSaving(row.checkout === 'stripe-sandbox' ? 'stripe' : 'demo');
    let message: Notice = {
      tone: 'warning',
      text: 'We could not confirm the payment. Check the latest invoice status before trying again.',
    };
    try {
      const options = {
        params: { header: { 'x-clinic': member.clinic }, path: { id: row.appointmentId } },
        signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
      };
      const { response, data } = await api.POST('/invoices/{id}/payment', options);
      if (ctrl.signal.aborted) return;
      if ([401, 403].includes(response.status)) return recheck();
      if (
        response.ok &&
        data?.status === 'open' &&
        data.url?.startsWith('https://checkout.stripe.com/')
      ) {
        // eslint-disable-next-line careflow/portal-navigation -- Hosted Stripe Checkout leaves this portal.
        window.location.assign(data.url);
        return;
      }
      if (response.ok && data?.status === 'paid')
        message = {
          tone: 'success',
          text:
            'Paid ' +
            price.format(row.cents / 100) +
            ' for your visit with ' +
            row.clinician +
            '. No money was charged.',
        };
      else if (response.ok && data?.status === 'expired')
        message = {
          tone: 'warning',
          text: 'Checkout expired. Review the invoice to start again.',
        };
      else if (response.status === 409)
        message = {
          tone: 'warning',
          text: 'This invoice has changed. Check its latest status below.',
        };
    } catch {
      // The transaction may have committed. Only repeat the read.
    }
    if (ctrl.signal.aborted) return;
    payment.current = null;
    setSaving(undefined);
    refresh(0, message);
  }

  const visible = rows?.slice(0, size);
  const due = visible?.filter((row) => row.status === 'pending');
  const history = visible?.filter((row) => row.status !== 'pending');
  function line(row: Invoice) {
    const sandbox = row.checkout === 'stripe-sandbox';
    const amount = price.format(row.cents / 100);
    const date = visitDate.format(new Date(row.startsAt));
    return (
      <li className="bill-line" key={row.appointmentId}>
        <div className="bill-visit">
          <strong>{row.clinician}</strong>
          <time dateTime={row.startsAt}>{date}</time>
        </div>
        <span className="bill-amount">{amount}</span>
        {row.checkout === 'unavailable' ? (
          <Alert tone="warning">Checkout unavailable. Try again later.</Alert>
        ) : row.status === 'pending' ? (
          <Dialog
            onOpenChange={setReviewing}
            trigger={
              <Button
                disabled={!!saving || refreshing}
                aria-label={'Pay now for ' + row.clinician + ', ' + date}
              >
                Pay now
              </Button>
            }
            title="Confirm payment"
            description={
              sandbox
                ? row.inCheckout
                  ? 'We will check your existing payment before resuming checkout. No money will be charged.'
                  : 'Use a test card on Stripe Checkout. No money will be charged.'
                : 'This payment is simulated. No money will be charged.'
            }
            confirm={'Confirm ' + amount + ' AUD'}
            cancel="Go back"
            onConfirm={() => void pay(row)}
          >
            <div className="bill-review">
              <strong>{row.clinician}</strong>
              <span>{date} · Sydney time</span>
              <div>
                <span>Consultation</span>
                <strong>{amount} AUD</strong>
              </div>
            </div>
          </Dialog>
        ) : (
          <div className="bill-result">
            <Badge tone={row.status === 'paid' ? 'success' : 'neutral'}>
              {row.status === 'paid' ? 'Paid' : 'Refunded'}
            </Badge>
            <span>
              {sandbox
                ? 'Stripe test card'
                : row.channel === 'card'
                  ? 'Demo card'
                  : 'Demo Medicare'}
            </span>
          </div>
        )}
      </li>
    );
  }

  return (
    <>
      <PatientHeading title="Billing" headingRef={title}>
        <p>Test payments only. No money changes hands.</p>
      </PatientHeading>
      <PatientTools clinic={member.clinic}>
        <Button
          variant="ghost"
          aria-busy={refreshing}
          onClick={() => refresh()}
          disabled={!!saving || refreshing || !rows}
        >
          <RefreshCw size={16} aria-hidden /> Refresh
        </Button>
      </PatientTools>
      {visible?.some(
        (row) =>
          row.status === 'pending' && row.inCheckout && row.checkout === 'stripe-sandbox',
      ) && (
        <Alert>
          Waiting for Stripe confirmation. This page updates automatically. Use Pay now to
          resume checkout.
        </Alert>
      )}
      {saving && (
        <Alert>
          {saving === 'stripe' ? 'Checking Stripe Checkout…' : 'Confirming simulated payment…'}
        </Alert>
      )}
      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {error ? (
        <div className="bill-retry">
          <Alert tone="danger">We could not load your invoices.</Alert>
          <Button onClick={() => refresh(page, notice)}>Try again</Button>
        </div>
      ) : !rows ? (
        <Skeleton variant="rows" label="Loading invoices" />
      ) : (
        <>
          {!rows.length && (
            <p className="bill-empty">
              {page
                ? 'No more invoices.'
                : 'Your invoices will appear here after a consultation is completed.'}
            </p>
          )}
          {!!due?.length && (
            <section aria-labelledby="due">
              <h2 id="due" className="cf-heading">
                Amount due
              </h2>
              <ul className="bill-due">{due.map(line)}</ul>
            </section>
          )}
          {!!history?.length && (
            <section aria-labelledby="payments">
              <h2 id="payments" className="cf-heading">
                Payment history
              </h2>
              <ul>{history.map(line)}</ul>
            </section>
          )}
          {!!rows.length && (
            <p className="bill-caption">Visit dates in Sydney time · All amounts in AUD</p>
          )}
          {(page > 0 || rows.length > size) && (
            <nav aria-label="Invoice pages">
              <Button
                variant="secondary"
                disabled={!!saving || refreshing || !page}
                onClick={() => refresh(page - 1)}
              >
                Previous
              </Button>
              <Button
                variant="secondary"
                disabled={
                  !!saving || refreshing || rows.length <= size || (page + 1) * size > 10000
                }
                onClick={() => refresh(page + 1)}
              >
                Next
              </Button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
