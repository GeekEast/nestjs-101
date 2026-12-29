# Dispatch business intents inside the modular monolith

Status · Accepted

## Context

Patient booking, delegated booking and waiting-list matching change the same appointment. Previously two controllers created an open-ended change and a third reached the persistence port directly. Support and billing also had separate paths into a refund function. Controller-owned SQL made it difficult to distinguish a read projection from a business decision.

## Decision

Use the existing Nest CQRS buses in process. Keep the HTTP routes, OpenAPI document, portal cookies and tenant guards stable. Follow the [application conventions](../engineering/conventions.md#application-use-cases). Both staff and patient entry points dispatch the same intent with their authenticated actor. A patient search is a query even though its transport is POST.

| Use case | Application entry | Owner of atomicity |
|---|---|---|
| Book, reschedule, cancel, start, complete | [Five scheduling commands](../../apps/api/src/appointments/handlers.ts) | [SQL appointment adapter](../../apps/api/src/db/appointments.ts) |
| Receive a ticket or match one | [Waiting list handlers](../../apps/api/src/cloud/http.ts) | Ticket insertion or booking transaction including ticket consumption |
| Check in, call, leave, consent and draft | [Room handlers](../../apps/api/src/care/room.ts) | Consultation room and its existing visit locks |
| Edit a chart or decide a prescription | [Chart commands](../../apps/api/src/care/consultations.ts) | Locked chart, revision and audit |
| Read a patient record or change sharing | [Record handlers](../../apps/api/src/medical-records/application.ts) | Medical records service including read audit |
| View the desk or resolve a review | [Support handlers](../../apps/api/src/support/application.ts) | Clinic-scoped desk operations. Refund uses the shared billing command |
| Read notifications or save preferences | [Notification handlers](../../apps/api/src/notifications/application.ts) | Consistent feed snapshot or conditional update |

Use case handlers may call the existing transaction owner. Preserve a single switch over valid facts at the appointment port. Do not add another transaction around bus dispatch. Temporal owns durable waits and retries, and the outbox owns publication after commit. The bus is synchronous from the caller's perspective and offers no durable delivery.

## Consequences

A handler per intent costs more classes and explicit module registration. [Architecture tests](../../scripts/context/application.test.mjs) check both portal entry points. [HTTP tests](../../test/cloud.test.ts) exercise real module wiring, guards and rollback. A focused service call remains appropriate for a simple lookup. Authentication callbacks, signed webhooks, file streaming and health probes retain their own transport adapters.

## Revisit

Add a dedicated read projection when measured query cost justifies it. Reconsider a separate read store only with a staleness budget, a replay plan and a consistency test. Reverting these adapters requires no schema migration.
