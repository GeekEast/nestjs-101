# Separate the organization, physical sites and supported consultation modes

Status · Accepted

[ADR 0035](0035-hybrid-booking.md) implements the booking boundary below. The Phone option reserves time only. [ADR 0048](0048-medical-records.md) allows a patient to link memberships while keeping clinic records separate.

## Context

One practice can serve remote patients and operate several physical sites. Splitting the practice into tenants per building would split patient histories and allow the same practitioner to be booked twice. The current [scheduling boundary](0003-postgresql.md) already serializes competing bookings on one half-hour slot.

## Decision

**P0-11** introduces a read-only service catalogue. The verified clinic key identifies the organization across membership, policy, SQL and events. North and South remain separate tenants. A location is a physical site within one tenant. No virtual site, global account or cross-tenant membership is required.

The catalogue lists active services and their supported options. Video and phone have no site. Each in-person option references one active site in that organization. A site can serve several services. These are capabilities only. They grant no availability, media access, permission to record, or clinical access.

**Next booking boundary (P0-12)**

- Start with the service, then mode and any required site. Offer a named practitioner or the earliest compatible slot. A preferred doctor or a follow-up from visit history may preselect criteria. Recheck current eligibility and capacity for both shortcuts.
- Publish a subset of compatible options against one practitioner slot. Every option competes for that same capacity. Keep 30-minute starts and durations. A mode is independent of who made the booking and how the patient pays.
- Resolve the fee on the server at booking. Freeze the service description, selected mode, applicable site details and agreed AUD cents. Preserve these terms on a compatible move. Keep invoice creation at completion. [Provider selection](0033-payment-provider.md) remains independent.
- Version the booking facts before writing these fields. Replay must preserve older visits with unspecified mode. Never derive historical terms from the latest catalogue.

## Consequences

Run the additive [migration](../../apps/api/src/db/schema.ts) and [API read grants](../../apps/api/src/db/migrate.ts) before rolling out the API. The lab seeds one service and fictional sites. No existing slots, appointments, invoices or facts change. The current booking UI and completion-time fee policy continue until scheduling adopts the catalogue. No video or phone session is created.

A single query gives a consistent view for this small directory. A missing organization fails closed. A valid empty catalogue returns an empty list. See [CAT-001 and CAT-002](../domain/business-rules.md). Roll back the API while leaving the tables in place. The down migration discards catalogue data and is for disposable tests only.

## Revisit

Revisit pagination and an editing workflow when staff maintain the catalogue. Revisit time zones before adding a site outside Sydney. Require a cross-mode race test, old-event replay and a price-change test before opening hybrid bookings.
