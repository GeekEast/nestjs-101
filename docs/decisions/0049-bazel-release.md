# Build the API and Web release layers with Bazel

Status · Accepted

## Context

[ADR 0025](0025-bazel-foundation.md) kept pnpm as the reference while the five workspace targets were migrated. Both platforms exercised those targets against pnpm. Rebuilding the entire product with both compilers on every change now adds cost. The public PR builder must stay outside the release trust boundary and the two images must remain independently deployable.

## Decision

Bazel owns the application layers. A Linux Bazel image target hands its declared tar to Docker BuildKit for OCI assembly. Keep the pinned Node and Nginx bases, native production dependencies, speech model checksums and non-root users. Using BuildKit for the final step preserves existing image scanning and registry tooling. That step needs a daemon and network and stays outside cacheable Bazel actions.

Preview and kind use Docker's isolated build context. Their compiler stage produces the same Bazel layer as the reviewed main publisher. The two allowlists are also the Preview fingerprint inputs. Include Bazel configuration, the launcher, each component's targets and any shared inputs in both publication triggers and fingerprints. Never substitute a host dist directory or pass a PR-built executable to a privileged publisher.

Require `bazel-gate` with `verify` and `offline`. Only the validated one-file promotion workflow can satisfy the gate without planning a source build. For ordinary PRs require the graph audit, the selection result and every selected matrix leg. Keep integration and browser suites with pnpm. Retain the manual comparison lab.

## Consequences

Cache only Bazel disk actions across GitHub runners. A protected main push saves a successful matrix leg. PRs and release builds restore only. An empty cache must work. Keep secrets, deployment data and credentials out of cached outputs. No shared cache enters the private Preview build job. Linux still recompiles offline with action caches disabled.

Roll out with both release targets checked in CI and both private Preview digests verified. Activate the new required context after its workflow reaches main, including the promotion path. Check actual running digests after the two automatic promotions. For recovery restore the affected prior pin first. See [build recovery](../engineering/bazel.md#rollback).

## Revisit

Measure archive size, restore time and action hits before adopting a cache server. Consider remote execution only if uncached work is the measured bottleneck.
