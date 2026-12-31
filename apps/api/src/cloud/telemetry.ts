import {
  context,
  metrics,
  propagation,
  ROOT_CONTEXT,
  SpanStatusCode,
  trace,
} from '@opentelemetry/api';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { hostname } from 'node:os';
import type { Request, Response, NextFunction } from 'express';
import type { DataSource } from 'typeorm';
import type { PostgresDriver } from 'typeorm/driver/postgres/PostgresDriver';

type Role = 'api' | 'relay' | 'worker';
const tracer = trace.getTracer('careflow');
const meter = () => metrics.getMeter('careflow');
let active = false;

// Opt in only in the process entry points. No auto-instrumentation of SQL,
// URLs, credentials or payloads. Each replica owns its own OTLP time series.
export function startSignals(role: Role) {
  const traces = process.env.CAREFLOW_TRACES_URL,
    series = process.env.CAREFLOW_METRICS_URL;
  if (!traces || !series) return async () => {};
  const resource = resourceFromAttributes({
    'service.name': 'careflow-' + role,
    'service.instance.id': hostname(),
  });
  const spans = new NodeTracerProvider({
    resource,
    spanProcessors: [
      new BatchSpanProcessor(new OTLPTraceExporter({ url: traces, timeoutMillis: 3000 }), {
        scheduledDelayMillis: 1000,
      }),
    ],
  });
  spans.register();
  const provider = new MeterProvider({
    resource,
    readers: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: series, timeoutMillis: 3000 }),
        exportIntervalMillis: 5000,
        exportTimeoutMillis: 4000,
      }),
    ],
  });
  metrics.setGlobalMeterProvider(provider);
  active = true;
  return async () => {
    await Promise.allSettled([spans.shutdown(), provider.shutdown()]);
  };
}

export function observePool(db: DataSource, role: Role) {
  if (!active) return;
  meter()
    .createObservableGauge('db_pool_waiting_connections')
    .addCallback((result) => {
      result.observe((db.driver as PostgresDriver).master.waitingCount);
    });
  if (role !== 'relay') return;
  const pending = meter().createObservableGauge('outbox_pending');
  const oldest = meter().createObservableGauge('outbox_oldest_age_seconds');
  meter().addBatchObservableCallback(
    async (result) => {
      try {
        const [row] = await db.query(
          'SELECT count(*) AS pending, COALESCE(EXTRACT(EPOCH FROM now()-min(created_at)),0) AS oldest FROM outbox WHERE sent_at IS NULL',
        );
        result.observe(pending, Number(row.pending));
        result.observe(oldest, Math.max(0, Number(row.oldest)));
      } catch {
        /* An unavailable database is a missing sample, never a healthy zero. */
      }
    },
    [pending, oldest],
  );
}
const counters = new Map<string, ReturnType<ReturnType<typeof meter>['createCounter']>>();
export function count(
  name:
    | 'booking_conflicts'
    | 'inbox_duplicates'
    | 'worker_processing_failures'
    | 'relay_publish_failures',
) {
  if (!active) return;
  if (!counters.has(name)) counters.set(name, meter().createCounter(name));
  counters.get(name)!.add(1);
}
export function recordLag(seconds: number) {
  if (active)
    meter().createHistogram('activity_projection_lag_seconds').record(Math.max(0, seconds));
}
export function traceParent() {
  const carrier: { traceparent?: string } = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent ?? null;
}
export async function traced<T>(
  operation: string,
  fn: () => Promise<T>,
  parent?: string | null,
) {
  if (!active) return fn();
  const ctx = parent
    ? propagation.extract(ROOT_CONTEXT, { traceparent: parent })
    : context.active();
  return tracer.startActiveSpan(operation, {}, ctx, async (span) => {
    try {
      return await fn();
    } catch (e) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw e;
    } finally {
      span.end();
    }
  });
}

export function httpSignals(req: Request, res: Response, next: NextFunction) {
  if (!active || req.path.startsWith('/health/')) return next();
  const begin = performance.now();
  // Do not trust a client trace header or put dynamic path segments in labels.
  tracer.startActiveSpan('http.request', (span) => {
    res.once('close', () => {
      const route = typeof req.route?.path === 'string' ? req.route.path : 'unmatched';
      const status = res.writableFinished ? res.statusCode : 499;
      const duration = (performance.now() - begin) / 1000;
      span.setAttributes({ 'http.route': route, 'http.response.status_code': status });
      if (status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      if (status === 409 && route === '/appointments' && req.method === 'POST')
        count('booking_conflicts');
      meter()
        .createHistogram('http_request_duration_seconds', {
          advice: { explicitBucketBoundaries: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5] },
        })
        .record(duration, { route, status });
      console.log(
        JSON.stringify({
          operation: route,
          component: 'api',
          status,
          seconds: duration,
          requestId: res.getHeader('X-Request-Id'),
          traceId: span.spanContext().traceId,
        }),
      );
      span.end();
    });
    next();
  });
}

export function workflowMetrics(db: DataSource) {
  if (!active) return;
  const names = [
    'notification_handoff_pending',
    'notification_handoff_age_seconds',
    'notification_email_pending',
    'notification_email_uncertain',
    'stripe_sandbox_due',
  ];
  const gauges = names.map((name) => meter().createObservableGauge(name));
  meter().addBatchObservableCallback(async (result) => {
    try {
      const [row] = await db.query(`SELECT count(*) AS pending,
        COALESCE(EXTRACT(EPOCH FROM now()-min(f.created_at)),0) AS age,
        (SELECT count(*) FROM notifications WHERE email IN ('pending','sending')) AS mail,
        (SELECT count(*) FROM notifications WHERE email='uncertain') AS uncertain,
        (SELECT count(*) FROM invoices WHERE status='pending' AND stripe_session IS NOT NULL
          AND (stripe_check_after IS NULL OR stripe_check_after<=now())) AS due
        FROM notification_outbox o JOIN outbox f ON o.event_id=f.event_id WHERE o.accepted_at IS NULL`);
      [row.pending, row.age, row.mail, row.uncertain, row.due].forEach((v, i) =>
        result.observe(gauges[i], Math.max(0, Number(v))),
      );
    } catch {
      // Missing data must not report a healthy queue.
    }
  }, gauges);

  const orders = meter().createObservableGauge('stripe_sandbox_refunds');
  const oldest = meter().createObservableGauge('stripe_sandbox_refund_oldest_age_seconds');
  meter().addBatchObservableCallback(
    async (result) => {
      try {
        for (const row of await refundBacklog(db)) {
          const attributes = { state: row.state };
          result.observe(orders, row.count, attributes);
          result.observe(oldest, row.age, attributes);
        }
      } catch {
        // Keep a failed refund query independent of checkout and notification telemetry.
      }
    },
    [orders, oldest],
  );
}

// Both API replicas observe the same work. Export only bounded labels and
// aggregate ages from the original request, including leased and retried rows.
export async function refundBacklog(db: DataSource) {
  const states = ['queued', 'pending', 'exception'];
  const rows = await db.query<{ state: string; count: string; age: string }[]>(
    `SELECT state, count(*) AS count, EXTRACT(EPOCH FROM now()-min(requested_at)) AS age
     FROM refund_orders WHERE state=ANY($1::text[]) GROUP BY state`,
    [states],
  );
  return states.map((state) => {
    const row = rows.find((r) => r.state === state);
    return { state, count: Number(row?.count ?? 0), age: Math.max(0, Number(row?.age ?? 0)) };
  });
}
