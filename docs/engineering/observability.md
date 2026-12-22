# Observability and data handling

[Dev operations](../runbooks/operations.md) reuses the local dashboard, trace storage configuration and receivers. Only the private Dev deployment requires a Grafana login. Treat the telemetry namespace as trusted. Use synthetic records throughout.

The [HTTP pipeline](../../apps/api/src/http.ts) assigns `X-Request-Id` before guards, sets no-store and reports successful handler duration via `Server-Timing`. Domain errors include a correlation ID. Audit records capture selected successful accesses and workflow changes. The relay and worker currently emit diagnostic warnings without message bodies.

For new diagnostics, use structured fields for operation, outcome, request ID, duration, retry count and component. Restrict identifier access. Never log request bodies, profile or chart text, credentials, cookies, tokens, full connection URLs or raw messages. Keep patient identifiers out of metric labels.

| Question | Useful signal | Current evidence |
|---|---|---|
| Is the SQL state consistent? | Snapshot, event and invoice mismatches | `pnpm reconcile` |
| Is asynchronous delivery recovering? | Pending rows, visible messages, in-flight messages and DLQ depth | [Runbook](../runbooks/delivery.md) |
| Is an outage amplifying work? | Timeline read failures and breaker state | API error codes and tests |
| Is user-visible latency acceptable? | Request percentiles, projection age and DB wait time | [Local delivery dashboard](../../infra/observe/delivery.json) and server timing |

[Cloud instrumentation](../../apps/api/src/cloud/telemetry.ts) starts only with both lab OTLP endpoints configured. It starts an internal trace and ignores incoming trace headers. The request log uses the route template, generated request ID, trace ID, status and duration. The transaction stores only a W3C traceparent and timestamp with the outbox row. The worker has read permission on just event_id, traceparent and created_at in that table. The queue still carries only the fact UUID. Existing rows may lack age and context. Never use these fields as a trust boundary.

The [telemetry test](../../apps/api/test/signals.test.ts) inspects exported data for synthetic sensitive values. [The rehearsal](../rehearsal.md) checks a trace across processes. Production dashboards, alert routing, retention policy and comprehensive auditing remain open. Avoid inferring an SLO from a single local test run.
