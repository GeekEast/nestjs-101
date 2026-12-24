# Arbitrate scheduling conflicts in PostgreSQL

Status · Accepted

## Context

Two API processes can see the same available slot. A second conflict occurs when a patient books two different practitioners for the same time.

## Decision

For fixed UTC half-hour slots, use two partial unique indexes. Exclude cancelled visits. Lock the existing visit before mutating its lifecycle or chart. Persist the snapshot, fact, outbox reference, audit entry and applicable invoice in one transaction. An in-process mutex would protect only one replica.

## Consequences

Clinician availability adds a publication flag. A second foreign key pairs the appointment slot ID with a stored generated value, true for non-cancelled visits and null after cancellation. PostgreSQL checks the pair against the slot and its publication flag. The original composite key still preserves clinic, time, practitioner and history. A stale booking or reschedule and a withdrawal cannot both commit. Checking availability only in the browser would allow both writers through.

The generated column rewrites the appointments table and requires a table lock. This is acceptable at lab scale. Plan a phased migration for a large database. Apply before the API rollout. An older replica may list a withdrawn slot or report a generic error, but the database still blocks the write. Roll back Web first, leave the additive schema installed and prefer a forward fix. Dropping the flag would reopen withdrawn slots.

Conflict is a normal 409. A blocked transaction can wait behind a competing write. Two valid moves can serialize and both succeed. [Reconciliation](../../apps/api/src/db/reconcile.ts) compares facts and snapshots without repairing either.

## Scheduled arrivals

A scheduled appointment already has a slot and an assigned practitioner. Reusing the walk-in matching protocol would try to book it again. Store temporary arrival and call times on the appointment under its row lock. Compare the reviewed booking version on check-in and issue a fresh arrival ID on re-entry. Check that ID on call and leave. Web also supplies it on start. Legacy callers omitting it must still have a current call. Repeated check-in while present returns the same arrival.

Two partial unique indexes enforce one arrival per patient and one called or started visit per practitioner within a clinic. A trigger clears both reservations on a move, cancellation or completion, including writes from older replicas. The rollback of a failed completion restores the active call. This couples release to the SQL schema and adds index work, but covers competing replicas without a queue worker. Arrival changes write audit records. Appointment facts and replay retain their existing scope.

Apply the additive migration before rolling the API and then Web. Index creation briefly blocks writers at lab scale. Older APIs can still start visits directly, so finish their rollout before using the room. Existing in-progress visits without an arrival remain accessible through the care API. Roll back Web first and keep the schema. Dropping the columns loses live check-ins.

## Revisit

For variable duration, evaluate range exclusion constraints. For stale clients, add expected-version semantics. Require overlapping and adjacent-window race tests before replacing the current indexes.
