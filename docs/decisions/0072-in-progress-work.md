# Protect in-progress work across independent releases

Status · Accepted

[ADR 0075](0075-release-verification.md) proposes generated operation lists and a local rehearsal of the readiness handoff.

## Context

Three portals share a private API. A reply can race with another member, the API can roll out after a portal, and a slow test refund can outlive a checkout scan. The [post-visit rules](0071-continuity.md) on ownership, clinician review and original booking terms still apply.

## Decision

- Keep reply edits in the current portal, actor, clinic, role, thread and action. Clear private edits on lost access or workspace disposal. Require the writer to compare uncertain or stale replies with the latest entries before resubmission. Never persist these edits to browser storage or send them automatically.
- Use a read-only POST for scoped inbox search. Keep free text out of URLs. Check permissions before filtering, counting, paging or returning the selected item. A cursor names a sort position and conveys no rights. Read each thread from the latest visible revision backwards. Keep the 16,000-byte UTF-8 report limit identical for pasted text, uploads and direct commands.
- Preserve [independent portal releases](0060-portal-applications.md). Declare hard dependencies in the [operation list](../../infra/web/required-api.json). Check the pinned API at promotion, including rollback. Newly required operations need private readiness evidence. Optional search uses the existing GET during rollout on a missing route only. Do not turn permission failures into compatibility fallbacks.
- Preserve the [checkout workflow](0053-persistent-workflows.md) history. Give refund scans a distinct Temporal queue and deadline. Both generations can briefly run in parallel. SQL leases and stable request identities remain authoritative. Expose aggregate state counts and ages without clinical or payment identifiers.

## Consequences

No new table, grant, broker or public endpoint is required. The [rolling release procedure](../runbooks/dev-delivery.md) checks declared operations, while OpenAPI diff and mixed-version tests cover payloads and fallbacks. An operator assertion is time-limited and tied to the main revision and API pin. The repository cannot independently see a private cluster.

Search returns 25 rows by default, at most 50, with up to 50 completed visits. Counts and focused item come from the same SQL statement. A new reply can move work ahead of a cursor. Refresh the first page for changes. Exact counts and free-text search still scan the authorized set. Historical GET readers keep the original full list until they are retired. Staff and active record choices remain clinic or patient scoped. Revisit indexes or a separate choices query after measuring larger clinics.

In-memory drafts cannot survive a tab close or full navigation. Resolve uncertainty by rereading the thread. Roll back with the prior compatible portal and retain pending orders for the [settlement procedure](../runbooks/durable-workflows.md). No new authority to refund or view charts is implied.

## Revisit

Retire legacy unpaged readers only after verifying that no supported portal or rollback needs them. Review the readiness handoff if the private cluster can provide a trusted release signal to CI.

## Verification

Use the [PostgreSQL scenarios](../../test/continuity.test.ts), [portal journeys](../../apps/web/test/continuity.spec.mjs), [mixed-release checks](../../scripts/platform/dev-promotion.test.mjs), [worker replay](../../apps/api/test/notifications.integration.ts) and [alert fixtures](../../infra/observe/tests/refunds.yaml). The outbox transport model and Lean booking and billing invariants are unchanged.
