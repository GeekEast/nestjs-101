# Automate independently verified Dev promotions

Status · Superseded

Replaced by [PR-native Dev checks](0017-dev-pr-checks.md) after GitHub declined the dispatch results.

## Context

The [API](0011-dev-delivery.md) and [Web](0015-web-delivery.md) have separate release records. Repeating the complete application and kind suites on a bot PR that changes one pin added nearly seven minutes of cloud checks to [the first Web promotion](https://github.com/GeekEast/nestjs-101/actions/runs/51007840222). GitHub also gates PR events created by the repository token on manual approval.

## Decision

Require a current PR with both GitHub Actions checks, `verify` and `offline`. Keep AI advisory. Review compatibility, including migrations, before merging features. Keep full CI on ordinary and mixed diffs. The [publisher](../../.github/workflows/publish-cloud.yml) serializes Dev promotion decisions after parallel builds and dispatches [read-only checks](../../.github/workflows/dev-promotion.yml) against each bot head. The privileged job runs reviewed main code only. It compares the exact parent, author, branches, tree and release record with the build result both before validation and before merging that SHA. Only a peer pin may advance during the build.

## Consequences

The publisher needs Actions write permission for dispatch. No personal token, administrator override or direct push is needed. Each check runs real validation. The cloud job renders the chart offline and the verification job checks context, language and release tests. Argo CD picks up each merge independently. The publisher cannot guarantee rollout health. Follow the [runbook](../runbooks/dev-delivery.md) for stale PRs and manual rollbacks. Terraform apply remains a separate approval. Production is outside this policy.

## Revisit

Reassess serialization if concurrent merges frequently strand a build. Require a coordinated release plan before introducing incompatible API or database changes.
