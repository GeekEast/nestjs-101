# Run cloud checks in parallel and reuse the Linux image targets

Status · Accepted

## Context

In [the first Bazel release](https://github.com/GeekEast/nestjs-101/actions/runs/52278908634), the Terraform mocks took 124 seconds and the kind rehearsal took 361 seconds on the same runner. Neither needs the other's outputs. The compiler stages in [ADR 0049](0049-bazel-release.md) started two Bazel installations from scratch.

## Decision

Run Terraform and the cluster checks on separate disposable runners. Both evaluate the same change and label policy. The required `offline` gate checks both job results and the selected rehearsal outcome. Keep the secret scan unconditional. Require evidence from all three jobs in the same attempt before private publication.

For hosted kind only, build both images with the Linux Bazel targets before the cluster starts. Reuse one Bazel server and the protected main action cache read-only. Scan those exact local images. Keep the two Dockerfile paths for local builds and private Preview. Share the Bazel version layer and dependency downloads on the same Docker builder. No PR runner supplies layers to Dev.

## Consequences

The extra runner can increase total compute time. A missing cache or an unavailable runner must never skip a selected check. The gate also confirms the successful rehearsal under its original step name for the publisher on the preceding main revision. Rerun all jobs together if an attempt lacks evidence.

## Revisit

Compare the longest required job, runner time and promotion latency separately. Revisit the split if runner queueing consistently costs more than the parallel work saves.
