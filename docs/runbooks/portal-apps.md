# Stage the standalone portals

[ADR 0060](../decisions/0060-portal-applications.md) describes the application boundaries. These instructions prepare two independent cutovers. A draft PR, its CI runs and a local render leave both environments unchanged.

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

1. Wait for no active labelled PRs or in-flight publications. The directory patterns have different depths. Changing generators with active records can prune those previews. Keep selective publication enabled and preserve the current gateway values and ApplicationSet for rollback.
2. Pass the same existing registry and region JSON used with `--records` to `node scripts/platform/preview-set.mjs --portals` on stdin. Review the generated four sources and render the shared edge chart with `splitPortals=true` and the existing private values. Inspect the diff before applying either. Use the existing private network, certificate and session policy.
3. Switch the ApplicationSet and gateway together during the drained window, then enable the repository variable `CAREFLOW_SPLIT_PREVIEW=true`. Keep `CAREFLOW_SELECTIVE_PREVIEWS=true`. Do not opt a PR based on pre-migration sources into split publication.
4. Test a fresh private PR. Its marker contains head, API, Patient, Clinician and Support digests in that order under the PR number. Verify the matching head and all four running images with the [demo check](pr-demos.md). Check the directory, the three sessions and sign-out isolation. A Support-only edit should rotate only Support. Check that the API pod, existing account and appointment survive. A docs push should only advance the head. Check removal of the record and workloads on close.
5. To roll back, drain labelled previews and publisher runs first, disable the variable, restore the `--records` generator and previous gateway release, then republish affected PRs. Never mix marker depths during a live migration.

## Dev cutover after separate approval

1. Keep the existing Web service and release pin. With main stable, enable `CAREFLOW_SPLIT_DEV=true` and manually dispatch Publish CareFlow Web on main to seed all three real pins. Never commit example digests. Each workflow uses the existing registry, role and checked promotion path. Check that all three promotions merged. Dispatch again on a newer main if an unrelated change made the builds stale.
2. Render `node scripts/platform/release.mjs --gitops --patient`, `--clinician` and `--support` separately using the existing sandbox outputs on stdin. Review the generated projects, sets and resource names. Bootstrap them and wait for the three new Services to be healthy before changing routes. By default, `pnpm dev:release` checks all three pinned digests and the API.
3. Review the [private routes](../../infra/tailscale/ingress/services.yaml). Argo CD tracks this directory on main with self-healing. Merge the two backend changes only after the standalone Services are healthy. Keep the Patient and Clinician Tailscale names and use the [Support tunnel](web-delivery.md#support-in-dev). Check clinic selection, deep links and session boundaries. Verify login, booking and sign-out with approved identities before retiring legacy resources. In hosted mode the Support tunnel is limited to the unauthenticated checks in the linked runbook.

## Independent Dev release and recovery

- For normal pushes the Web workflow selects portals by changed inputs. To retry a single release, choose **Publish CareFlow Web**, **Run workflow**, **main** and the portal name. The default **all** seeds all three. Manual selection uses the same immutable registry lookup, promotion PR and required checks. Confirm the chosen pin changed and other pins remained stable.
- To roll back one portal, branch from the latest main. Restore only its exact release file from a previously promoted main commit, for example `git restore --source=<known-good-commit> -- infra/environments/dev/support-release.json`. Submit a single-file PR. The validation job checks the historical file, revision and digest. Merge after checks, wait for Argo reconciliation and verify the route and running digest with `pnpm dev:release`. Restore the previous tip the same way to roll forward. A deployment restart or manual Argo change will not update Git.
- For full fallback, first confirm the original Web pin and application with `CAREFLOW_SPLIT_DEV=false pnpm dev:release`. Restore both ingress backends to `careflow-web` by reverting the cutover in Git and disable the repository variable. Keep the legacy application available until the replacement and rollback are verified. No database migration is required.
