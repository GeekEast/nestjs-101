# Check generated context in GitHub Actions

Status · Accepted

[ADR 0008](0008-context-policy.md) adds branch protection and separates policy checks from semantic suggestions.

## Context

The local hook in [ADR 0006](0006-shared-context.md) required per-clone setup, competed with existing hooks and changed the staging area during a commit. Browser edits and contributions from fresh clones missed the refresh.

## Decision

Run the same generator in [Verify CareFlow](../../.github/workflows/verify.yml) on every change. Line numbers in source and tests affect generated links, so a documentation-only path filter would miss drift. Keep pull request verification read-only and publish the proposed diff for review. Leave hand-written guidance with its owners.

When `main` drifts, let an isolated job propose the verified patch on a dedicated branch. Give only that job permission to write contents and pull requests. Never run package scripts in that job or publish from a pull request.

## Consequences

Contributors can run `pnpm context:sync` before pushing for faster feedback. CI catches drift later than a local hook and depends on runner availability. An invalid source still requires an author to fix it. A direct push can leave generated pages stale until someone merges the repair PR. GitHub bundles permission to create and approve PRs in one repository setting, so review changes to workflow permissions carefully. See [context maintenance](../engineering/context.md) for patch recovery and clone migration.

## Revisit

If generation becomes a material part of CI time, measure which inputs changed before adding path filters or caching.
