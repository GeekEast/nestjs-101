# Select expensive checks from the changed files

Status · Accepted

## Context

[ADR 0012](0012-dev-operations.md) pays for a kind preview on every PR to avoid a second set of path rules. [ADR 0025](0025-bazel-foundation.md) left selective CI out of the first Bazel phases. On a recent PR the required `offline` check took 476 seconds. The kind rehearsal took 292 of them and the Terraform mock plans 124. The browser tests took 245 of the 437 seconds in `verify`. Compiling and unit testing every workspace took 21 seconds. A documentation PR waited for all of it.

Bazel now holds the dependency graph of every workspace. The required jobs do not install Bazel. A cold analysis of two revisions costs more there than the 21 seconds it could save, and it would add a download to every required check.

## Decision

This replaces "every PR" in ADR 0012 and the selective CI exclusion in ADR 0025.

- [`scripts/ci/plan.mjs`](../../scripts/ci/plan.mjs) maps changed files to four checks: the browser tests, the kind rehearsal with its image checks, the Terraform mock plans and the Bazel jobs. Each workflow runs it and writes the decision to its job summary.
- The rules are a short ordered list of paths. A file that no rule matches runs every check. So do workflow, Bazel module and root manifest changes, because no rule names them.
- `verify` and `offline` keep their names and always report. Only steps inside them are skipped, and only on an explicit `false`. Lint, context, API compatibility, the integration suite, the models and the proofs run on every PR.
- The `impact` job audits the rules against the build graph on every PR. It runs [target-determinator](https://github.com/bazel-contrib/target-determinator), pinned by SHA-256, and fails when a changed Bazel target feeds a check that the rules would skip. It does not gate a required check.
- A push to main runs every check. A PR with the `preview` label does too in all three workflows, and adding the label starts them again.
- The [private preview publisher](../../.github/workflows/private-preview.yml) no longer trusts a successful `offline` alone, because the label can arrive while a run that skipped the rehearsal is still in flight. It reads the jobs of the triggering run attempt from GitHub and publishes only when the rehearsal step of that attempt succeeded.
- The scan of tracked files for secrets is not selected. It runs in `offline` for every change.
- Set the repository variable `CAREFLOW_FULL_CI` to `true` to run every check on every PR without a commit.

bazel-diff gave the same answers in a trial of ten changes. It had three major releases in eight days and no licence that GitHub recognises. Letting the graph decide inside the required jobs was rejected for the cost above. Selecting single Bazel targets was rejected because a clean compile and test of all of them takes under a minute and the pnpm comparison needs every output.

## Consequences

A PR that changes only documentation, formal models or integration tests skips the rehearsal, the plans, the browser tests and the Bazel jobs. An API or Web source change still runs the rehearsal. The path rules are a second statement of the dependency graph. They can fall behind it, and the audit reports that only on the PR that exposes the gap, in a check that does not block merging. A file outside the graph with a wrong rule is not detected by the audit. The run on main is the remaining evidence. Review found three such cases before merge: a browser specification that serves `apps/api/openapi.json`, the test manifest in the API image and a platform script that the Bazel comparison imports. Before a rule skips a check, list what that check reads and everything else the skipped step does. A lockfile change runs everything except the Terraform plans, although the graph could narrow it.

## Revisit

Let the graph decide when lockfile or shared configuration PRs become frequent, or when the audit fails more than once. Return to every check on every PR if a skipped check hides a failure that main then reports.
