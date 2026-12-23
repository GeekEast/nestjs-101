# Isolate browser sessions by preview host

Status · Superseded

[ADR 0023](0023-portal-sessions.md) retains host isolation and adds portal cookie selection.

## Context

[ADR 0014](0014-private-previews.md) strips all cookies at the shared TLS gateway. A browser can submit valid credentials but immediately loses its session. Forwarding all cookies could expose parent-domain credentials to branch code or allow a response to set a cookie for a sibling preview.

## Decision

Retain the admission, lifecycle, data isolation and bearer support of ADR 0014. On the [preview gateway](../../infra/preview-edge/templates/edge.yaml), hide upstream cookies. Only a successful session creation at `POST /api/auth/session` with a UUID may issue `__Host-careflow-preview`. Rebuild it with Secure, HttpOnly, SameSite=Strict, Path=/, no Domain and a 900-second lifetime. Expire it on successful logout. Translate only this cookie into the API's `sid` under `/api/`. Reject foreign Origin and cross-site or sibling Fetch Metadata on that prefix. Keep direct API paths and static content cookie-free.

## Consequences

Each preview has a separate browser session and disposable database. A revision reset invalidates existing sessions. The gateway trusts the reviewed branch with its own synthetic session. Keep the dedicated browser profile and owner-only admission. The [TLS regression test](../../scripts/platform/preview-sessions.mjs) runs against the chart image in Cloud preflight. Also verify registration, reload and logout on the actual preview. Roll back the gateway to restore bearer-only reviews if isolation fails.

## Revisit

Review this translation when the API changes session identifiers, endpoints, lifetime or status codes, or before allowing additional authors or cross-origin clients.
