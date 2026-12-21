# Observability and data handling

The [HTTP pipeline](../../apps/api/src/http.ts) assigns `X-Request-Id` before guards, sets no-store and reports successful handler duration via `Server-Timing`. Domain errors include a correlation ID. Audit records capture selected successful accesses and workflow changes. The relay and worker currently emit diagnostic warnings without message bodies.

For new diagnostics, use structured fields for operation, outcome, request ID, duration, retry count and component. Restrict identifier access. Never log request bodies, profile or chart text, credentials, cookies, tokens, full connection URLs or raw messages. Keep patient identifiers out of metric labels.

| Question | Useful signal | Current evidence |
|---|---|---|
| Is the SQL state consistent? | Snapshot, event and invoice mismatches | `pnpm reconcile` |
| Is asynchronous delivery recovering? | Pending rows, visible messages, in-flight messages and DLQ depth | [Runbook](../runbooks/delivery.md) |
| Is an outage amplifying work? | Timeline read failures and breaker state | API error codes and tests |
| Is user-visible latency acceptable? | Request percentiles, projection age and DB wait time | Only handler timing is implemented |

Request correlation across the queue, production dashboards, alert thresholds and comprehensive access auditing remain open. Avoid inferring an SLO from a single local test run.
