# Bind appointment retries and hosted sign-in to the original caller

Status · Accepted

## Context

A client can lose a booking confirmation after commit. A patient reviewing an old slot can also cancel a later reschedule. These failures need different checks. The [separate portals](0023-portal-sessions.md) must keep the same access boundaries when a hosted issuer authenticates a member.

## Decision

Return [Problem Details](https://www.rfc-editor.org/rfc/rfc9457) for Nest HTTP failures. The problem type and code are stable. Status, safe detail and request ID help the caller recover. Preserve legacy domain messages and statusCode. Never include raw exception text, SQL, callback URLs, credentials or rejected values. Retryability describes a transient condition. A client still needs a safe operation to retry.

Apply optional Idempotency-Key to booking, rescheduling and cancellation through the appointment controller. A new key identifies each intent. Use 1 to 128 ASCII letters, digits, dots, colons, underscores or hyphens. The authenticated clinic, member and role scope the key. Hash a command reconstructed from validated fields, including the precondition. Acquire a PostgreSQL transaction advisory lock before reading the receipt. Under READ COMMITTED the next statement sees the winner. A matching receipt returns the original successful representation, even after a later move. A changed fingerprint returns 409 key_reused. A failed write rolls everything back. Keep the snapshot in the same transaction as the appointment, audit, fact and outbox. An external cache would introduce another commit boundary.

Return the scheduling ETag on appointment commands and the single history read. The patient client sends a single strong If-Match value, the quoted appointment UUID, a colon and the reviewed version inside the quotes. Compare it under the existing appointment lock after access checks. Return 412 precondition for a stale tag and 400 for unsupported syntax. Keep expectedVersion and its 409 stale response for existing callers. Replays precede precondition evaluation. Legacy callers may still omit both. The tag covers schedule changes only. Arrival and clinical revisions use separate controls.

Use the [OIDC authorization code flow](https://auth0.com/docs/get-started/authentication-and-authorization-flow/authorization-code-flow-with-pkce) with a confidential client, PKCE, state, nonce and signature verification. A five-minute browser binding and a single-use database row let a second replica complete the callback. The callback accepts only the configured return origin and saved portal. A provisioned issuer, subject and clinic map to an existing member. The database supplies roles and rechecks the binding on session use. Never link by email or provider role. Rotate the presented same-portal session atomically on login. Keep the 15-minute HttpOnly session and existing video renewal limit. Explicit sign-in requests a fresh provider login. Local logout revokes the application session only.

## Consequences

Run migration 23 and the updated grants before deploying the API, then Web. Deploy with hosted sign-in disabled. Apply the [hosted login runbook](../runbooks/hosted-login.md) as a separate decision. Keep migrations on rollback. Drain mixed versions before relying on replay or switching identity modes. The API needs write access to receipts and pending grants and read-only access to the identity mapping. New application instances invalidate sessions from a different authentication mode. Revoke old sessions before switching modes in either direction.

A receipt contains scheduling data. Do not log it. Logical expiry is 24 hours, with bounded opportunistic deletion on successful new keyed writes. Expired rows can persist on idle installations. The Web client retains read-first recovery on a lost response. The protocol does not protect unrelated endpoints, anonymous callers sharing a lab principal, provider calls, or a retry with a new key.

See [transaction tests](../../test/reliability.test.ts), the [two-replica identity test](../../test/oidc.test.ts) and the [scheduling models](../../formal/scheduling/README.md).

## Revisit

Revisit when another domain needs identical retry semantics, when expired receipt storage grows during idle periods or before provisioning hosted access for staff. Require a role revocation test and a rollback exercise before enabling a shared tenant.
