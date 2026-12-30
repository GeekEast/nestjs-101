# Separate platform identity from clinic authorization

Status · Accepted

[ADR 0066](0066-authorization-enforcement.md) adds request enforcement in the explicit local authorization profile. The default API retains this decision.

## Context

A clinician can work in two organizations. A patient can have linked local records with independent sharing decisions. A single login must never combine their permissions. The [hosted login](0057-patient-onboarding.md) and [portal session](0023-portal-sessions.md) boundaries remain in force. We have synthetic users and no production migration traffic.

## Decision

- **A. Identity.** Project a platform account from verified issuer and subject bindings in PostgreSQL. An organization membership is one member ID, clinic and role. A clinic currently represents an organization. Select exactly one membership before issuing a session. In the password lab an explicit patient link can anchor a shared credential. It cannot bind a hosted identity.
- **B. Authorization.** Use the NestJS authorization module for route eligibility and named operations. Apply ownership, assignment, active treatment, sharing and field filtering next to the resource. The database transaction retains control of state changes and disclosure. Preserve existing appointment and chart domain predicates.
- **C. Relationships.** Exercise a self-hosted SpiceDB with a dedicated PostgreSQL datastore in a disposable local Compose project. Only the test adapter knows how to reach it. Its subject is a clinic membership. A relationship from a platform account to every resource would bypass clinic selection.
- **D. Evidence.** Compare the local policy and the graph offline on synthetic scenarios with independent expected results. Skip per-request shadow authorization. It would require live relationship replication, outage handling, reconciliation and private telemetry before there is representative traffic. Keep the API and its existing checks independent of the lab.

## Consequences

No account table backfill, permission union, new browser token or change to the clinic selector is required. The account is a read model. A patient joining another clinic still needs an explicit binding for hosted sign-in there. The API makes no SpiceDB calls. Graph or transport errors fail the [local comparison](../runbooks/authorization.md).

The lab measures policy agreement for supplied facts. It cannot establish replication freshness, production latency, session invalidation or a safe cutover. A graph allow never releases unfiltered chart fields or authorizes an invoice state transition on its own.

## Revisit

Before any graph enforcement, define the writer, replay and revocation guarantees, including what a request observes if projection stops. Use a new decision for a deployment or live comparison. Reconsider shadow traffic only if representative cases escape the fixture suite and a bounded migration needs it. Revisit identity storage when a user needs multiple issuers or durable account lifecycle operations.
