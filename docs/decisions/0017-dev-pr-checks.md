# Run Dev release checks on pull request events

Status · Accepted

[ADR 0049](0049-bazel-release.md) adds `bazel-gate` to `verify` and `offline` for both ordinary and promotion PRs.

## Context

The validation runs in [ADR 0016](0016-dev-auto-promotion.md) passed on the correct commit, yet GitHub rejected both merges. [Manually dispatched checks are ineligible for PR rulesets](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks). Using the repository token for PR creation also held CI for approval.

## Decision

Use an installation token from a private GitHub App for Dev proposal creation and updates. Limit the installation to this repository and store credentials in the main-only promotion environment. Run [read-only PR checks](../../.github/workflows/dev-promotion.yml) on one release record. Keep the GitHub Actions checks `verify` and `offline` mandatory for up-to-date PRs. Run full suites for code and mixed diffs.

Serialize promotions after parallel API and Web builds. A peer release may advance during the build. The main publisher checks the current parent, exact bot head, single-file tree and ECR digest before waiting and again before merging that SHA. Require both successful jobs in the App-triggered PR run. Merge with the repository token subject to branch protection. Keep Terraform apply under independent human approval.

## Consequences

The App key needs rotation. Its installation has write access to contents and pull requests. Protect main and the promotion environment. CI needs no personal token, bypass, Actions write permission or Kubernetes credentials. Review migration and mixed-version safety before feature merge. Check Argo CD health after release. Manual rollbacks restore one previous record at a time through review. See [Dev delivery](../runbooks/dev-delivery.md).

## Revisit

Consider a different identity if the repository moves to an organization with keyless App authentication. Revisit serialization for coordinated releases.
