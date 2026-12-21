# Require deterministic context checks and keep AI review advisory

Status · Accepted

## Context

[Generated pages](0007-context-actions.md) can stay current while a rule loses its regression test or a proof relies on an obsolete assumption. A solo maintainer needs an enforceable baseline and a way to find less obvious conflicts.

## Decision

Require a current PR and the GitHub Actions `verify` check on `main`. Compare rule IDs, test callbacks, the contract entry point and adopted decisions with the merge base. Keep semantic review in a separate read-only workflow. Run a pinned local model on the runner and show candidate edits with excerpts. People decide which changes to adopt.

## Consequences

Authors can reproduce the gate without a model. A wording change to an invariant also requires test evidence. The checks cannot judge assertion quality. The model costs runner time, samples large diffs and can miss conflicts or invent consequences. An unavailable reviewer leaves the PR mergeable once required checks pass. See [maintenance](../engineering/context.md) for operation and limits.

## Revisit

Review false positives and missed conflicts before expanding coverage. Move a repeated finding into the required check only when a deterministic condition and a regression test can express it. Revisit approval counts when more maintainers join.
