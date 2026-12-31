# Verify portal dependencies before promoting a release

Status · Proposed

## Context

The three [browser applications](0060-portal-applications.md) release independently. [ADR 0072](0072-in-progress-work.md) relies on manually maintained operation lists and a private readiness check. A missing declaration can let a new reader go first. A green Argo CD application can still be running yesterday's API.

## Decision

Use the existing TypeScript compiler to discover requests from each portal entry. Check the resulting [manifest](../../infra/web/required-api.json) in source CI and keep the dependency-free promotion job reading data from Git. Default to a hard dependency. Admit a fallback only for a reviewed reader with a tested fallback operation. Keep the previous consumer working across additive API changes and verify wire changes with the pinned OpenAPI comparison tool.

Evaluate two self-hosted controllers in an isolated [release rehearsal](../runbooks/release-rehearsal.md). Kargo can wait on Argo CD. The CareFlow gate binds that wait to a pending candidate, the API release record, real processes and a completed migration. Argo Rollouts can test a second Patient version behind a separate Service before directing any ordinary traffic to it.

Keep the current GitHub App as the sole Dev promotion writer. Installing controllers, granting Git or cluster access and replacing the manual handoff in Dev remain separate decisions. Portal releases continue through the protected PR flow. Do not give an application controller a Git write credential for this trial.

## Consequences

- Source checks cost a compiler traversal. A shared component may be counted even when unreachable by a particular role. Treat the report as a conservative dependency inventory, never as an authorization policy.
- The first release of the expanded manifest needs a one-time readiness check per portal. The old lists did not attest to the extra calls. Historical release checks remain bounded by the evidence at that revision.
- A standby replica and analysis Jobs use temporary capacity. A failed bundle check retains the serving version. A destructive migration may prevent a safe API rollback and requires a forward fix.
- The isolated trial adds no standing service. A hosted deployment would need controller upgrades, certificate lifecycle, scoped credentials, observability and an owner. Re-evaluate the cost against a smaller handoff using the current publisher.

## Revisit

Before a Dev switch, prove that a controller restart, a concurrent main change and duplicate delivery cannot publish a superseded candidate. Require a single writer, protected PRs, fresh compatibility checks, independent releases and a tested recovery path. Verify that capacity and operational cost fit the environment.
