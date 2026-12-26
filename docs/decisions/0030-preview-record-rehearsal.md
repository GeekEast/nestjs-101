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

### Selective publication

The [publisher](../../.github/workflows/private-preview.yml) keeps the existing shadow path by default. The candidate runs only when the repository variable `CAREFLOW_SELECTIVE_PREVIEWS` equals `true`. Leave it unset while Argo CD expects head tags. The candidate keeps the previous ready label and published link during an update.

1. A trusted job fingerprints bare Git objects using the build recipe on main. It accepts only a canonical record for this PR with its matching marker. For each matching input fingerprint it checks an immutable registry tag containing the component, PR number, original build revision and fingerprint against the recorded digest. Legacy tags need a cold build. Unknown inputs get a fresh random key for this run.
2. The credential-free build job receives only the selection. It saves exactly the images built. When both images qualify for reuse, it skips the checkout, Docker commands and artifact transfer. The publisher checks the trusted emulator separately by its Dockerfile hash.
3. The registry job pushes missing tags and rechecks all three images. The separate Git writer publishes the two component digests together using the existing head checks. Only a successful write for a still-current PR permits activation. The publication head advances even when both build revisions stay unchanged.

An unavailable registry or unexpected digest stops the update. A missing tag at planning time triggers a rebuild of its component. A missing tag during final verification requires a new run. A failed partial push can leave immutable tags for the retry. Selective mode does not measure image content or post shadow predictions. Correct reuse depends on the Docker allowlists, pinned inputs and trusted tag writers.

We tried a Helm file parameter referencing a second source at another revision of the same repository. The pinned Argo CD repo server rejected those conflicting revisions. The Matrix generator worked with a local Git remote and a synthetic GitHub pull request list.

## Consequences

The original Git file generator stopped the entire set on a single truncated JSON file. The directory generator never parses record contents. A broken JSON file leaves the last published marker intact. The next successful publication replaces both paths. Cleanup discovers either path and removes both by PR number, including when the JSON is missing. The [write ordering](0028-preview-release-records.md) and single fast-forward check still apply. Git tests verify the physical tree after concurrent publications and cleanup.

This isolates record corruption. The state branch, Git connectivity and controller remain shared dependencies. Treat marker paths as trusted deployment inputs. Someone with branch write access could change a digest or create duplicate matches. Deletion and force-push protection alone do not prevent ordinary writes.

The lab keeps PR 19 open with truncated JSON while PR 18 rolls out and closes. It checks Application status, Deployment images, Pod identities, a synthetic session and cascading deletion before repairing PR 19. The two image variants of each component differ by a Docker label. The GitHub response is synthetic. The lab does not exercise GitHub authentication, cloud registry access, the shared gateway or Tailscale.

## Revisit

The [demo verifier](../runbooks/pr-demos.md) checks the published head and both running digests in record mode. The selective writer uses the same [App and branch rules](../runbooks/private-previews.md#protect-the-state-writer) as the shadow writer and cleanup. The planner reads records with its read-only workflow token.

Before a live cutover, verify the writer boundary and republish any eligible PR with a legacy JSON-only record. Drain in-flight publications before switching the ApplicationSet and enabling the candidate. Rolling back to the tag renderer requires publishing both legacy tags for each current head first. Neither lab changes a cluster outside kind or changes repository settings.
