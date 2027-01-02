# Reserve a released appointment for one patient decision

Status · Accepted

## Context

One [hybrid slot](0035-hybrid-booking.md) can advertise several visit types. A cancellation or move frees capacity while other people may already be reviewing it. A late notification or a duplicate request must never displace a booking. The earlier matching exercise automatically assigns work and remains isolated from this patient choice.

## Decision

A patient can keep one active request per clinic. Match the exact service option, including the practice for an in-person visit, optional clinician, Sydney morning or afternoon and 7, 14 or 28 calendar days including today. Use the oldest eligible request by database sequence. Skip the releasing patient and anyone already booked at that time. Staff cannot promote a favourite or accept for a patient.

The cancellation or move locks the affected slots in stable order. The same transaction offers the old slot, across all modes, when more than three minutes remain. Ordinary slot publication stays public. The patient has up to ten minutes and must decide at least two minutes before the visit. No appointment is created by joining or receiving an offer. Confirming creates an additional appointment at the current reviewed terms through the existing command, receipt, audit, fact and outbox transaction. Keep other appointments intact.

The active offer is the notice. The foreground portal rechecks every 15 seconds and shows the deadline in Sydney time. A hidden tab, offline browser or slow network can miss the window. We do not send time-sensitive links through a separate mail queue. A stale tab has no booking authority. The server rechecks ownership, current quote and expiry under lock. The normal notification pipeline handles a confirmed visit.

Decline and staff removal release immediately to the next eligible request. The existing Temporal minute activity closes up to 25 due requests per pass. A 90-second handoff after expiry blocks ordinary booking while a successor can still be invited. Nobody can accept the expired offer during this interval. Once the grace period ends, the slot reopens even during a worker outage. A late sweep closes the old record without taking the slot back. A later cancellation starts a fresh matching decision.

## Consequences

Apply the additive migrations before starting the API and worker. The first backfills the latest message revision from entry history and keeps it current for older writers. This costs one update on a new message and a one-time scan on migration. The second installs partial unique indexes and guards for old booking and withdrawal paths. Grant the application role access through the normal migrator. Deploy portals after the API. An older portal may display a stale opening and must handle a conflict. For rollback revert portal and application images and retain the expanded schema and history. Older workers cannot advance the queue, so resume the current worker before relying on handoff. Never drop a populated list.

Support sees active requests for its clinic and outcomes for offers made in the past seven days. A hold shows no patient name on the clinician schedule. All-month refund exceptions stay manager-only and separate from report months. See [acceptance](../runbooks/product-acceptance.md#released-appointments), [SCH-010 tests](../../test/waitlist.test.ts) and the [bounded model](../../formal/scheduling/Waitlist.tla).

## Revisit

Revisit scan capacity if overdue holds often return to public booking before the next offer. Measure missed offers before adding delivery channels. Multiple simultaneous preferences, clinical triage and automatic moves require separate consent and fairness decisions.
