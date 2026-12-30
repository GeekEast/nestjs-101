# Manage and verify clinic permissions

## Where access comes from

Auth0 authenticates an identity. Follow the [binding procedure](hosted-login.md) to connect a verified issuer and subject to a pre-approved staff membership. Use a separate membership for each workplace. A new hire cannot obtain staff privileges through patient signup. The Dev test identities have [additional restrictions](dev-portals.md).

| Decision | Owner | How it changes |
|---|---|---|
| Which operations a role can perform | Engineering review | Update [named operations](../../apps/api/src/access/authorization.ts), matching [graph policy](../../infra/authorization/schema.zed) and negative tests together. |
| Who works at a clinic | Manager and identity operator | Managers request [invitations and access changes](#team-access). Only the identity operator can bind a verified staff identity. |
| Who treats a patient | Scheduling and clinical teams | A booked encounter assigns the clinician. Only an active treatment relationship qualifies for shared history. |
| What another clinic can see | Patient | Grant or withdraw sharing for linked records. Only confirmed active facts can be shared. |

Reception can coordinate visits and request a billing review. The manager role (stored as `admin`) can also resolve a review or refund a simulated payment. Neither role grants clinical chart access. For offboarding, revoke the exact clinic binding and its sessions, verify that the old session fails, and check unaffected clinics. An identity provider change alone cannot revoke an existing application session. Never patch SpiceDB relationships manually to manage staff. Synchronization would overwrite them.

## Enforce on local requests

Run `pnpm lab:authorization` with Docker Desktop running and the usual local API port free. In another terminal run `pnpm dev:web`. The API uses the local staff passwords and a new disposable database. Only synthetic accounts belong here. Stop the API with Ctrl+C to remove the lab database and its isolated Compose project. The shared PostgreSQL container stays up.

Run `pnpm lab:authorization --smoke` for an unattended startup, Support login, protected read, deliberate outage and cleanup. It selects a free port. Run `pnpm test:authorization:sync` for the concurrent revocation and recovery checks.

Under [ADR 0066](../decisions/0066-authorization-enforcement.md) an unprojected grant may temporarily return 403 for Support or an empty shared section for the treating clinician. A graph failure returns 503 when a graph answer is needed. Check worker progress and restore the graph before retrying. The patient can still withdraw consent. The normal local API and Preview use their existing policy.

## Compare clinic permissions locally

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

## Private Dev

[ADR 0067](../decisions/0067-dev-authorization.md) extends the same request rules to Dev. Run `pnpm authorization:rehearse` in a disposable kind cluster first. It checks TLS, rejected clients, the read/write boundary and a persisted permission after restart. Also run `pnpm test:authorization:sync` for worker faults.

1. Confirm the Sydney Dev context, a working backup and room for the connection pools. Review and approve the separate operations Terraform plan. It provisions only the secret container and access for External Secrets. Keep credentials out of Git, plans, CLI arguments and logs.
2. Check both logins and the graph database are absent. Run [bootstrap.sql](../../infra/authorization/bootstrap.sql) once as the database operator connected to `careflow` over verified TLS. Provide independent random hex values as `GRAPH_PASSWORD` and `PROJECTOR_PASSWORD` through a private channel. Database creation runs outside the role transaction. Inspect ownership and privileges before retrying a partial installation.
3. Populate `/careflow/dev/authorization` with the graph connection in `SPICEDB_DATASTORE_CONN_URI`, an independent random hex `SPICEDB_GRPC_PRESHARED_KEY` and the projector connection in `DATABASE_URL`. Use postgres URLs with the private instance endpoint, port 5432, `sslmode=verify-full` and `sslrootcert=/trust/global-bundle.pem`. The graph uses `careflow_graph` as login and database. The projector uses `careflow_projection` on `careflow`.
4. Apply [the authorization project and application](../../infra/environments/dev/authorization.yaml). Wait for External Secrets, certificates and a ready graph. On an empty database the local proxy installs the schema once. A restart preserves existing schema and relationships. Review schema upgrades separately. Roll the server and clients after rotating credentials or trust roots.
5. Verify [API promotion](dev-delivery.md) includes the new chart and worker. Render the existing ApplicationSet with `--gitops --project-authorization` instead of `--gitops --workflows`. Compare the diff before applying. The migration installs the outbox, grants and initial receipt. Only the worker can write the graph. Check `careflow-projection` readiness, `careflow-authorization-dev-v1` workflow progress and `projection.current()` from that workload. It requires a matching graph generation and no pending receipts. Stop on any mismatch.
6. Change just the mode with `--gitops --enforce-authorization`. Verify API replicas have reader certificates only, the same image as the worker, and a working Support decision. Run `pnpm dev:smoke` with dedicated synthetic identities. Check denial for a different clinic and verify that shared facts still require the current assignment and consent.

If cutover fails, restore the reviewed `project` mode and verify SQL-only API health. Keep the triggers, logins, receipts and graph intact. There is no per-request fallback. The worker loses readiness after 45 seconds without a successful sync. Inspect TLS, grants and the Temporal queue before restarting it. For a rebuild, an operator can insert one default row into `authorization_outbox` and verify the generation advances. Never clear pending receipts or edit relationships by hand.

## Team access

A manager can open **Team access** in the Support account menu. Use **Members** to review the source of each clinic grant and **Roles** to compare presets. **Changes** shows the latest 100 actions at the clinic. The local and Preview manager handle is `admin`. Use the private Preview password helper. The dedicated hosted smoke account remains Reception.

1. Confirm the clinic. Choose **Invite staff**, a synthetic name and a proposed role. No email is sent. Give the invitation ID to the authorized identity operator through a private channel. The ID alone grants no access.
2. The operator verifies the person, clinic and role independently, including clinical credentials for practitioners. Resolve the configured issuer and verified staff subject using [hosted login](hosted-login.md). Never match by handle, email or display name. Check the pending ID, clinic and role against the audit trail. Stop on any mismatch.
3. After draining old API replicas, use a private parameterized connection as the migration owner. Execute `SELECT bind_staff_invitation($1,$2,$3,$4,$5)` with clinic, invitation UUID, stored role (`admin`, `receptionist` or `practitioner`), exact issuer and staff subject. Keep the values out of logs, shell arguments, the repository and chat. The application login has no execute grant. Existing bindings are never overwritten.
4. Verify **Identity verified** in Changes. Test sign-in, clinic scope and a denied operation. Preview has no hosted identity and stops at pending or withdrawn.
5. Suspend first for urgent revocation. Arrange cover for existing appointments before removing the membership. A manager can restore suspended access. Removed memberships keep their historical attribution. Verify projection convergence in Dev. After using this feature, keep a release that enforces membership state during recovery.
