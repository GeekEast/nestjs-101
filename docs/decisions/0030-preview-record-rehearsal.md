# Rehearse independent preview rollouts in kind

Status · Proposed

## Context

The [shadow publisher](0029-shadow-selective-previews.md) checked the two image predictions on five successive heads of [PR #100](https://github.com/GeekEast/nestjs-101/pull/100). A successful prediction cannot prove that a Web change leaves the patient signed in. The preview database and session state live in the API Pod. A single change to its template replaces both.

## Decision

Keep the tag-based ApplicationSet as the default. Exercise the candidate in a disposable cluster with `pnpm cloud:preview-records`. The candidate joins two generators in order.

1. The PR generator retains the author, base and label filters. Its input is an open PR, even when an older record still exists after closure.
2. The Git directory generator matches `rollouts/<number>/*/*/*` on `preview-state`. An eligible PR without a matching directory produces no Application.

The [writer](../../scripts/platform/preview-record.mjs) validates the release and writes two paths in the same Git tree. The full JSON record retains fingerprints, build revisions and content hashes for publication checks. An empty marker makes the deployment coordinates visible to the directory generator.

```text
previews/pr-<number>.json
rollouts/<number>/<head>/<api-digest-hex>/<web-digest-hex>/ready
```

Both charts come from main. The renderer restores the digest prefix. Each chart checks the PR number and revision format and pins its own image in the fixed registry. The Application carries the published head as an annotation. A documentation-only change leaves both Pod templates unchanged. A chart change on main can still cause a rollout.

We tried a Helm file parameter referencing a second source at another revision of the same repository. The pinned Argo CD repo server rejected those conflicting revisions. The Matrix generator worked with a local Git remote and a synthetic GitHub pull request list.

## Consequences

The original Git file generator stopped the entire set on a single truncated JSON file. The directory generator never parses record contents. A broken JSON file leaves the last published marker intact. The next successful publication replaces both paths. Cleanup discovers either path and removes both by PR number, including when the JSON is missing. The [write ordering](0028-preview-release-records.md) and single fast-forward check still apply. Git tests verify the physical tree after concurrent publications and cleanup.

This isolates record corruption. The state branch, Git connectivity and controller remain shared dependencies. Treat marker paths as trusted deployment inputs. Someone with branch write access could change a digest or create duplicate matches. Deletion and force-push protection alone do not prevent ordinary writes.

The lab keeps PR 19 open with truncated JSON while PR 18 rolls out and closes. It checks Application status, Deployment images, Pod identities, a synthetic session and cascading deletion before repairing PR 19. The two image variants of each component differ by a Docker label. The GitHub response is synthetic. The lab does not exercise GitHub authentication, cloud registry access, the shared gateway or Tailscale.

## Revisit

Before a live cutover, restrict the state writer and republish any eligible PR with a legacy JSON-only record. Keep the previous preview enabled during a build, verify any reused digest in the registry and commit a complete record before enabling a new preview. Check both the recorded head and running digests before announcing readiness or recording a demo. The existing publisher still withdraws readiness on a push and builds both images. Applying the candidate alone would still lose preview data.
