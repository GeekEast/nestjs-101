# Share slot capacity and freeze booking terms

Status · Accepted

## Context

[ADR 0034](0034-hybrid-catalogue.md) introduced service options. A clinician can offer a remote or in-person consultation at the same time. Independent slots would allow double booking. Repricing at completion would change an agreement after the visit.

## Decision

P0-12 keeps the half-hour grid and both unique indexes from [ADR 0003](0003-postgresql.md). The clinician publishes option IDs for one service and at most one physical site. An empty stored array denotes unspecified availability from legacy requests. Reopening a withdrawn time replaces the option list. Filter by active option before pagination. Legacy callers without an option see only unspecified slots.

The catalogue returns a review token derived from the displayed terms. On booking, lock the selected slot against republication and resolve the active option in the verified organization. Compare the token before writing. Accept no client amount. Keep the original price when moving to another compatible time with the same practitioner. Reject a changed physical address. A follow-up starts a new booking at current terms.

Only a hybrid booked fact has schemaVersion 2. The separate version field orders lifecycle facts. Preserve the service description, duration, option, location and AUD cents in SQL and replay them without a catalogue lookup. Later facts inherit those terms. Older histories stay unspecified and keep completion-time clinic pricing. Clinical notes, payment details and personal addresses never enter facts. The cloud queue still receives one opaque event ID per change.

## Consequences

Run the additive HybridBooking migration before the API. It assigns option IDs, seeds the two existing fees and leaves old appointment terms null. Table grants continue to cover the added columns. Earlier Web builds can still use unspecified slots. New Web falls back to that path with a pre-hybrid API. During mixed API rollout an older writer may reject a hybrid request. Database guards reject missing option terms and an inconsistent invoice amount. Retry reads after rollout before submitting a fresh choice.

Roll back Web first. Keep the new reader and schema for existing v2 visits. If the API needs rollback, pause hybrid writes and restore a compatible reader before resuming. Down migration is destructive and reserved for disposable tests. A catalogue outage prevents new hybrid bookings. Existing terms remain available from the appointment history API.

## Revisit

The option array simplifies a small, bounded list. Deactivated or removed options disappear from discovery and fail on write. Review a relational offering table before supporting multiple services per opening or editable site schedules. Video, telephone and attendance workflows remain separate.
