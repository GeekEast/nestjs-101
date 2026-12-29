# Compare clinic permissions locally

Use this lab for changes to [authorization](../decisions/0062-platform-authorization.md), membership boundaries or the [relationship schema](../../infra/authorization/schema.zed). Docker Compose, Node and the installed pnpm workspace are sufficient. No running API, hosted login, application database or cloud credentials are required.

```sh
pnpm test:authorization
```

```mermaid
flowchart LR
  T[Synthetic cases] --> A[NestJS policy]
  T --> G[SpiceDB via loopback]
  G --> P[(Disposable PostgreSQL)]
  A --> C{Compare}
  G --> C
  E[Expected decisions] --> C
```

The [runner](../../test/spicedb.ts) starts a uniquely named Compose project, migrates the datastore, installs the schema, and writes synthetic relationships. It generates temporary credentials and publishes only the HTTP gateway on a random loopback port. Fully consistent checks follow each change. The test stops and restarts SpiceDB while PostgreSQL stays up, then removes that project's containers, network and temporary storage. The first run may pull the pinned images.

| Subject | Allowed example | Denied example |
|---|---|---|
| Patient | Read their own chart projection | Read another patient's chart or schedule on behalf of others |
| Assigned practitioner | Treat during an active encounter | Treat after completion or read an unlinked source |
| Other practitioner | Work on their own appointments | Read this encounter, including from another clinic |
| Reception | Check in a patient or request review | Read a chart or refund an invoice |
| Manager | Resolve a review in the acting clinic | Refund from a different clinic or after loss of the role |

A passing comparison needs the expected result, the local decision and the graph decision to agree. One negative control deliberately delays revocation in the graph. It must detect a stale allow and then confirm denial once the relationship is removed. A missing or conditional decision fails the test. A chart permission covers access to the role-specific view only. The API still removes draft and internal fields. Browser sessions, claim restrictions and the actual record locks have separate tests in the [verification map](../engineering/testing.md#verification-map).

**Exercise.** In the [fixture](../../test/spicedb.e2e.ts), temporarily omit the graph deletion of the sharing grant. The next read should fail the comparison. Restore the deletion and run again. This illustrates why comparing identical starting facts cannot prove a live revocation protocol.

If the process is killed, inspect `docker compose ls --all` for the exact `careflow-auth-<uuid>` from the test log. Remove only that project's resources. Do not reset the application database or print container environments. Run `pnpm verify` separately with the normal local dependencies to exercise the session, membership and disclosure paths.

## Recovery

Use the existing local application PostgreSQL service and an isolated Compose project for Temporal, SpiceDB and its own PostgreSQL datastore. The project inherits the existing Temporal service, with a private volume and a random loopback port. No existing Temporal instance or workflow is required.

```sh
docker compose up -d --wait postgres
pnpm test:authorization:sync
```

The [exercise](../../test/authorization-sync.e2e.ts) creates a new synthetic database, applies the opt-in migration, performs appointments through the API and runs the real worker. It removes the disposable database and Compose project on completion. The existing PostgreSQL service stays up. The ordinary migration list never enables this lab.

```mermaid
flowchart LR
  A[Appointment outbox] --> Q[Authorization outbox]
  B[Membership and sharing writes] --> Q
  Q --> T[Temporal Activity]
  S[(Current SQL facts)] --> T
  T -->|Conditional delta and generation| G[(SpiceDB)]
  T -->|After success only| C[SQL checkpoint and exact receipts]
```

| Failure or exercise | Evidence to inspect |
|---|---|
| SQL rollback or late commit | A rollback creates no work. A change committed after a snapshot remains pending. |
| Graph write succeeds and the reply is lost | Expect one intentional Activity failure. Temporal retries using fresh SQL facts. The original appointment outbox stays untouched. |
| Worker stops and the patient withdraws sharing | The API returns no shared entries immediately on the next read. The disconnected graph may still allow access. The resumed workflow removes the grant. |
| Delayed old writer | The generation check rejects the stale update even after the queue drains. |
| Missing assignment and extra manager role | Call `projection.requestRebuild()` in the local runner. The next pass restores the missing relationship and deletes the extra grant. |
| Empty graph with schema installed | A changed or absent generation prompts reconciliation without any new business event. |

An operator can check `projection.current()` for a matching generation and an empty pending set. It is a progress indicator only. If a write fails, keep the receipts and inspect local connectivity, the schema and the atomic write limit. Restore the schema before rebuilding a lost datastore. Never force the checkpoint forward, purge the outbox or use raw graph answers to bypass SQL. See [ADR 0063](../decisions/0063-authorization-projection.md) for the single-writer boundary and limits.
