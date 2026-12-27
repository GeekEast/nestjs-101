# Share ephemeral speech across private Dev replicas

Status · Accepted

## Context

[Local speech](0040-local-speech.md) assumes one API process. Dev has two replicas and each room refresh can reach either one. A second participant with the same identity would evict the first. Sticky sessions cannot tie two portals together. The lab must keep speech out of charts, durable events, diagnostics and patient responses.

## Decision

Keep the appointment lock as the single point of admission. Only the replica committing the transition to a fresh local grant may start a listener. A retried grant never starts another listener. Each replica has capacity for one session. A busy or restarted owner falls back to manual notes for that visit. Do not restore from a stored grant.

Dev uses the same image and local English model. Gate the feature on the isolated sandbox queue, synced secrets, Dev chart configuration and exact media endpoints. The child trusts only the projected media certificate for internal WSS on port 8443. Nginx allows the RTC upgrade and the two existing room management methods. Browser routes and network permissions stay unchanged. Room creation explicitly reserves the third place only when transcription is supported.

Use one dedicated PostgreSQL LISTEN connection per participating API. Each successful one-second lease check publishes a bounded snapshot keyed by the current arrival. Encrypt and authenticate it using AES-GCM with a random nonce and a separate HKDF-derived key from the shared server secret. Other database roles can observe notifications. Never send cleartext speech. Split large messages below PostgreSQL's payload limit within a single statement. Accept only authenticated complete snapshots, expire in four seconds and refresh in full after missed delivery. Never write speech to a business table or outbox. Notifications are transient transport, not a guarantee against temporary database or operating system buffering.

Both reads and writes still require the current clinic, participant, portal and decision. A withdrawal or end immediately fences subsequent database reads and sends a stop notification. A disconnected owner must independently renew against PostgreSQL or stop. Revocation does not rely on notification delivery. A browser clears the workspace on refresh. Reviewed text already added to manual notes is separate.

## Consequences

This adds modest database traffic for a synthetic lab, including full snapshots when idle. Connection loss or clock skew can hide the workspace. A dropped stop signal can delay process exit until the next lease check or timeout. A deployment can interrupt transcription. Drain video calls first. No new cloud dependency or public media path is required.

## Revisit

Before broadening beyond synthetic Dev, evaluate independent key management, clock skew, notification volume, consent and retention obligations, inference capacity, medical accuracy and dedicated subscriber ownership. Revisit transport if concurrent active sessions or long transcripts become common. See the [activation and rollback checks](../runbooks/video.md#private-dev-speech).
