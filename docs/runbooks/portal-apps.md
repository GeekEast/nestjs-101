# Stage the standalone portals

[ADR 0060](../decisions/0060-portal-applications.md) describes the application boundaries. Dev and Preview have independent release controls. A draft PR, its CI runs and a local render leave both environments unchanged.

## Local evidence

Run `pnpm dev:web` to work on all browser routes against one local API. For the standalone builds run `pnpm --filter @careflow/web build:portals`. The compatibility build remains `pnpm build:web`.

| Role | Vite output under apps/web | Bazel bundle | Image target | Dev release under infra/environments/dev |
|---|---|---|---|---|
| Patient | patient-dist | `//apps/web:patient` | `//:patient_image` | patient-release.json |
| Clinician | clinician-dist | `//apps/web:clinician` | `//:clinician_image` | clinician-release.json |
| Support | support-dist | `//apps/web:support` | `//:support_image` | support-release.json |

Run `pnpm storybook:build` and `pnpm test:ui`. The standalone browser tests use an explicit guest response to verify the session header, reload and asset links. The other portal journeys exercise the shared development server. Use synthetic accounts only.

The following steps exercise local images and the two gateway layouts on a Linux image builder with Docker, Helm, OpenSSL and Bazelisk.

```sh
for role in patient clinician support; do
  bash scripts/bazel/release.sh "//:${role}_image" "careflow-${role}:preflight"
done
node scripts/platform/portal-images.mjs
node scripts/platform/preview-sessions.mjs
node scripts/platform/preview-sessions.mjs --portals
```

Inspect a portal with `docker run --rm -e WEB_MODE=preview -p 127.0.0.1:8190:8080 careflow-support:preflight` at `/support`. In this mode the gateway owns API requests. A bare container can only test static routes.

## Preview cutover after approval

For a Preview-only rollout of shared build changes, prefix the **merge commit title** with `[preview-only] ` (including the space). The two Dev publishers skip that main push. The normal required checks, main verification and private Preview workflows still run. Confirm both Dev publish jobs were skipped and compare both Dev pins to their prior values. The marker does not freeze unrelated pushes, change the Dev mode or block a manual dispatch.

Complete the [operator prerequisites](private-previews.md#operator-bootstrap) first. Use the verified Dev context, existing private network, certificate and session policy. Never paste manifests or Terraform output into a PR.

| Starting point | Before applying |
|---|---|
| New installation | Keep publication paused until the gateway and ApplicationSet are healthy. |
| Split reinstall | Preserve both publisher flags and the existing gateway values. Check each active PR has a valid record and matching marker. Stop if the mode differs. |
| Change of mode | Drain labelled previews and in-flight publishers first. Save the current gateway values and ApplicationSet for rollback. Switching directory depths with active records can prune previews. |

Review the rendered manifests privately. Supply the verified zone and preserve any additional private overrides. The following commands only render the configuration.

```sh
helm template preview-edge infra/preview-edge -n careflow-edge \
  --set-string "domain=$PREVIEW_ZONE,zoneId=$(terraform -chdir=infra/preview-dns output -raw zone_id)" \
  --set splitPortals=true
terraform -chdir=infra/environments/dev output -json sandbox | node scripts/platform/preview-set.mjs --portals
```

1. Compare the render with the live configuration. Require a Matrix generator reading `preview-state` with five fields after the PR number (head, API, Patient, Clinician, Support), four sources in that component order and a route for each portal. Stop on any mismatch.
2. In the approved window, install or upgrade the gateway with the reviewed values and apply the reviewed project and ApplicationSet together. Wait for `certificate/preview-edge` in `careflow-edge` to be Ready. Inspect `applicationset/careflow-previews` in `argocd` for reconciliation errors.
3. Confirm both repository variables before resuming publication. On a new installation enable selective publishing first, then split publishing. Keep both enabled on reinstall.

```sh
gh variable set CAREFLOW_SELECTIVE_PREVIEWS --body true
gh variable set CAREFLOW_SPLIT_PREVIEW --body true
```

**Verify the cutover.** Test a fresh private PR based on current sources. Verify the matching head and all running images with the [demo check](pr-demos.md#establish-the-recording-target). Check the directory, the three sessions and sign-out isolation. A Support-only edit should rotate only Support. Verify the API Pod, account and appointment survive. A docs push should only advance the head. Check removal of the record and workloads on close.

**Rollback to combined Web.** Drain labelled previews and publisher runs. Disable only `CAREFLOW_SPLIT_PREVIEW`, restore the previous gateway values and the `--records` generator, then republish affected PRs. This legacy mode has two sources and a three-field marker. Keep selective publishing enabled unless you separately [roll back selective publishing](private-previews.md#roll-back-selective-publishing).

## Dev bootstrap

1. On an initial installation use the existing main pins. If a pin is missing, manually dispatch Publish CareFlow Web for that portal on main. Never commit example digests. Each workflow uses the existing registry, role and checked promotion path. Check that all three promotions merged. Dispatch again on a newer main if an unrelated change made the builds stale.
2. Render `node scripts/platform/release.mjs --gitops --patient`, `--clinician` and `--support` separately using the existing sandbox outputs on stdin. Review the generated projects, sets and resource names. Bootstrap them and wait for the three new Services to be healthy before changing routes. By default, `pnpm dev:release` checks all three pinned digests and the API.
3. Review the [private routes](../../infra/tailscale/ingress/services.yaml). Argo CD tracks this directory on main with self-healing. Route each private host to its matching standalone Service only after it is healthy. Preserve the Patient and Clinician names. Provision the [Support callback and staff binding](hosted-login.md) before relying on its private route. Verify clinic selection, deep links, session isolation, login, a synthetic booking and sign-out before retiring legacy resources.

## Independent Dev release and recovery

- For normal pushes the Web workflow selects portals by changed inputs. To retry a single release, choose **Publish CareFlow Web**, **Run workflow**, **main** and the portal name. The default **all** seeds all three. Manual selection uses the same immutable registry lookup, promotion PR and required checks. Confirm the chosen pin changed and other pins remained stable.
- To roll back one portal, branch from the latest main. Restore only its exact release file from a previously promoted main commit, for example `git restore --source=<known-good-commit> -- infra/environments/dev/support-release.json`. Submit a single-file PR. The validation job checks the historical file, revision, digest, selected contracts and [Rollout support](release-rehearsal.md#operate-dev-portals). Recover by forward repair for a pre-Rollout chart. Merge after checks, wait for Argo reconciliation and verify the route and running digest with `pnpm dev:release`. Restore the previous tip the same way to roll forward. A deployment restart or manual Argo change will not update Git.
- If multiple portals fail, check common dependencies first. Restore each affected portal with its own reviewed record. Keep the private hosts, callbacks and clinic bindings unchanged. The compatibility image is for local tooling and does not receive Dev promotions.

## Retire an earlier shared Web installation

1. Confirm the private routes point only to standalone Services. Verify all four releases, a single-portal rollback and recovery, and the signed-in staff journey. Check any remaining cluster consumers before removing resources.
2. Check the old `careflow-web` Application owns only the legacy Service and Deployment. Stop its ApplicationSet with orphan propagation before removing the old release file. Keep the Git revision and registry artifact for recovery.
3. Remove only that Application, its two resources and its unused project. Remove the obsolete split flag after the standalone-only publisher is active. Verify all portal endpoints, health and running digests again. Keep the operator, registry, charts, Preview and API unchanged.
