# Verify portal dependencies before promoting a release

Status · Proposed

## Context

The three [browser applications](0060-portal-applications.md) release independently. [ADR 0072](0072-in-progress-work.md) relies on manually maintained operation lists and a private readiness check. A missing declaration can let a new reader go first. A green Argo CD application can still be running yesterday's API.

## Decision

Use the existing TypeScript compiler to discover requests from each portal entry. Check the resulting [manifest](../../infra/web/required-api.json) in source CI and keep the dependency-free promotion job reading data from Git. Default to a hard dependency. Admit a fallback only for a reviewed reader with a tested fallback operation. Keep the previous consumer working across additive API changes and verify wire changes with the pinned OpenAPI comparison tool.

Evaluate two self-hosted controllers in an isolated [release rehearsal](../runbooks/release-rehearsal.md). Kargo can wait on Argo CD. The CareFlow gate binds that wait to a pending candidate, the API release record, real processes and a completed migration. Argo Rollouts can test a second Patient version behind a separate Service before directing any ordinary traffic to it.

Keep Dev writes in the existing main-only promotion job. The GitHub App proposes a single pin. The repository token merges the checked head through branch protection. Neither credential enters the cluster. Kargo can observe Argo CD and reconcile its own project. Its wait step can run again after controller replacement. Treat completion as a prompt to inspect fresh state. Never send a Git mutation from the wait step.

Build the portals independently. Use GitHub Actions concurrency groups to queue eligible proposals and serialize changes to main. Re-read main inside the lock and reject intervening source changes and same-target changes, including a change followed by a revert. Recheck the API confirmation immediately before every merge request. Keep the private operator handoff until a separate review establishes a trustworthy way to return fresh evidence. Installing controllers or enabling automated feedback in Dev requires a separate decision.

Rehearse the return path with one standard Systems Manager Parameter Store string per portal in the existing AWS Emulator. The observer publishes a short-lived readiness result against an immutable request. The publisher reads the latest value before queueing and checks the same version again before each write. Git owns the candidate and the selected release. This keeps the private side free of GitHub credentials and the publisher free of cluster credentials. A public webhook would add an inbound trust boundary. A second queue would still need a durable readiness check after a retry.

Prepare a disabled Patient pilot. A fixed [Kargo project](../../infra/release-platform/templates/patient.yaml) can automatically create a wait-only Promotion when a Warehouse discovers a candidate. Limit its Argo CD project to the three Kargo object types. Operators separately own controller installation, admission, RBAC and the observer. Keep the [IAM and parameters](../../infra/release-feedback/main.tf) in an independent operator state. The observer needs exact-name reads to recover a previous acknowledgement without extending its lifetime. The publisher has read-only access through a main-only environment. The pilot does not enable either hosted connection.

Keep an unchanged result stable across restarts. After a peer portal wins the queue, discard the old admission, check Git history and obtain evidence for the new base outside the lock. Stop on a different attempt, API history change, source change, rollback of the target or exhausted budget. See the [pilot checks](../runbooks/release-rehearsal.md#e1--reconcile-outside-the-lock).

## Consequences

- Source checks cost a compiler traversal. A shared component may be counted even when unreachable by a particular role. Treat the report as a conservative dependency inventory, never as an authorization policy.
- The first release of the expanded manifest needs a one-time readiness check per portal. The old lists did not attest to the extra calls. Historical release checks remain bounded by the evidence at that revision.
- A standby replica and analysis Jobs use temporary capacity. A failed bundle check retains the serving version. A destructive migration may prevent a safe API rollback and requires a forward fix.
- A held image can exist without a promotion PR. The operator must dispatch the affected portal again. A busy queue can outlast a confirmation. A stale proposal stops and requires a new run against current main.
- A five-minute observation bounds staleness and can expire during CI. Replacing even a positive observation invalidates a queued proposal. The lab assumes one trusted observer per portal. Overwriting a parameter cannot atomically coordinate multiple writers or prevent a health change after the final read.
- The isolated trial adds no standing service. A hosted deployment would need controller upgrades, certificate lifecycle, scoped credentials, observability and an owner. Re-evaluate the cost against a smaller handoff using the current publisher.

## Revisit

Before a Dev switch, repeat the [local failure cases](../runbooks/release-rehearsal.md#ef-02--wait-for-the-right-api) against protected test PRs. Check queue saturation, lost replies, credential boundaries, the capacity budget and a return to manual confirmation. A local rehearsal cannot attest to hosted scheduling or runtime health at the instant GitHub merges.

For hosted feedback, first review delivery of the trusted request, observer identity and serialization, expiry and revocation, read visibility, IAM limits and the wake-up mechanism. A parameter update alone does not trigger a GitHub workflow. Keep the current operator path until those checks pass.
