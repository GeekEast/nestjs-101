# Private PR previews

## Review a change

1. Open an owner-authored PR from a trusted branch of this repository targeting main. Add `preview` only after reviewing the code and who can push. Leave `preview-ready` to automation. Forks and other authors use [kind](operations.md).
2. The label runs every selected check for the head. The publisher builds only after the kind rehearsal succeeded in the Cloud preflight run that triggered it. A run that skipped the rehearsal publishes nothing and says so in its summary. The publisher fetches that head and builds both images from its tree, so each image receives only the files that the allowlist beside its Dockerfile admits. The rehearsal and Dev build the same way. After Cloud preflight and image publication, connect to Tailscale and follow **Open Web** for the directory or **Open Swagger UI** in the GitHub Actions PR comment. It points to `https://pr-<number>.<preview-zone>/docs`. The comment confirms publication of both images. Each preview has an API pod with local data and a separate Nginx pod without egress. The four-pod quota accommodates two simultaneous previews. Argo polling and startup can still take several minutes. Retry a 502 after the rollout. Use a clean browser profile. Register a synthetic patient, obtain a bearer token and book a seeded slot. Check the patient timeline. Never enter real records or Dev credentials.
3. Push a change. The same comment switches to an update notice while the next build runs. Expect several minutes of downtime, a fresh database, new credentials and an empty queue. Confirm the previous login fails. Closing the PR or removing `preview` triggers Argo cleanup and replaces the link with a disabled notice. Verify the Application, Deployments, Services, ConfigMap and policies are gone. The shared wildcard still resolves and the gateway should report an unavailable upstream.

## Shadow release record

Each publication also posts a second comment, **Preview release record · shadow mode**. It decides nothing. Both images are still built and published for every head, and the link above does not wait for it. The comment says for each image whether a [selective publication](../decisions/0029-shadow-selective-previews.md) would have built it or reused the earlier one, and whether the image that was built anyway agrees.

- **Would have reused, same content.** The prediction held.
- **Recorded without a content hash.** The tag of this head existed before the run, for example after `preview` was removed and added again at one head. The registry keeps the earlier image, and this run did not measure it. Nothing is wrong. That image is no baseline, so the next head is reported as built.
- **The record names another pull request.** The file was not used and is replaced by this publication. Find out who wrote it.
- **Wrong reuse prediction.** The input fingerprint is unchanged and the image differs. The `report` job fails. Download the `image-content` artifact of this run and of the previous run for the PR and compare the two lists for that image. A file that only holds a time belongs in the skipped list of [`image-content.mjs`](../../scripts/platform/image-content.mjs). Any other file is an input that the allowlist does not name.
- **No record was written.** The comment lists the result of each job. The preview is not affected. Read the failed job in the linked run.

The record of a PR is `previews/pr-<number>.json` on the `preview-state` branch. Closing the PR or removing `preview` removes it through **Retire preview release record**, which starts after **Retire private preview link** and removes every record whose PR is closed or no longer opted in. A run that fails names the record it could not decide and leaves it. The same cleanup runs daily at 03:17 UTC and removes what was left. To remove it at once, run the workflow by hand on `main` with `gh workflow run retire-preview-record.yml --ref main`. It takes no input and never removes the record of a PR that is open and opted in. GitHub turns the daily run off after 60 days without activity in the repository. Enable the workflow again in the Actions tab. Never edit the branch by hand and never push to it with force. A wrong record is replaced by the next publication.

The writer also commits an empty marker at `rollouts/<number>/<head>/<api-digest-hex>/<web-digest-hex>/ready`. The marker and JSON change together. Cleanup handles both paths and can remove either one left behind. If JSON is damaged, leave the PR open and republish through the trusted workflow. Check that the replacement matches the head and both published digests. Never reconstruct a marker by hand.

## Rehearse the candidate locally

Leave `CAREFLOW_SELECTIVE_PREVIEWS` unset. The live renderer still expects two tags for every head. Read [the cutover prerequisites](../decisions/0030-preview-record-rehearsal.md#revisit) before changing either side.

Run `pnpm cloud:preview-publish` with Docker, Git and Bash (Git for Windows on Windows). The lab runs the workflow build shell against synthetic files and the real allowlists. A temporary Registry listens on the Docker engine's loopback interface. A separate temporary Git remote receives the records. The lab checks actual builds and pushes for a cold start (three including the emulator), Web only (one), documentation (zero), API only (one) and shared inputs (two). It compares both recorded digests to Registry responses and removes its containers, image tags and directories. This exercises neither GitHub credentials nor ECR.

Run `pnpm cloud:preview-records` with Docker Desktop or Docker Engine, kind, kubectl, Helm, Git and curl available. The command builds the local images, creates a disposable kind cluster with a private kubeconfig and installs the pinned Argo CD Core controllers. It serves a synthetic PR list and a temporary Git repository on the kind network. It needs no cloud credentials.

The lab truncates PR 19's JSON while it stays open. Check that its Pods keep their identities and that PR 18 retains its patient session after documentation and Web changes. The API replacement resets that session. PR 18 must roll out and clean up while PR 19 is still broken. A new publication repairs PR 19. Its final closure must remove its resources even with the marker still present. The harness removes its cluster and Git server on exit.

The [candidate](../decisions/0030-preview-record-rehearsal.md) uses `preview-set.mjs --records` in the lab only. Keep the operator bootstrap below on the default renderer. The two labs check publication and consumption independently.

## Protect the state writer

Keep the `dev-promotion` environment limited to the `main` branch, with the CareFlow App installed on this repository only. The record and cleanup jobs request Contents write for Git. The normal workflow token reads PRs. Never copy the private key into a branch or a repository secret.

1. Merge the App-backed writer before enforcing the new rule. Drain old runs. On an existing empty branch run `gh workflow run retire-preview-record.yml --ref main -f verify_writer=true`. This performs the normal sweep, then fast-forwards the same empty tree once. The optional check refuses an absent or populated branch. Leave it off for routine cleanup.
2. In GitHub rulesets, target exactly `refs/heads/preview-state`. Keep the existing deletion and non-fast-forward blocks with no bypass. In a separate active ruleset restrict creation and updates with the installed CareFlow App as the only always-bypass integration. Use the App ID, never the installation or bot user ID.
3. Repeat the manual verification. Confirm the new commit has the previous tip as its only parent and the tree is unchanged. Check the effective rules and the bypass lists. If the writer fails, pause publication, check the selected App, main restriction and installation permissions, and retry. If necessary disable only the new writer rule while repairing access.

## Browser acceptance

After the smoke test, follow [PR demos](pr-demos.md) for visible outcomes while the exact head is live. Finish before asking for acceptance. Closing the PR retires its recording target.

Keep a single `pr-<number>` host. Open `/patient` and `/clinician` side by side in one browser profile. Use the [disposable doctor](developer.md#reusable-test-accounts). Refresh both tabs, sign out in one and confirm the other remains signed in. The gateway accepts one matching portal cookie on each scoped API request. The two tabs share the same origin and database. Avoid untrusted scripts.

For a patient identity change, open `/patient` on the current PR host. Create a new synthetic account, refresh, sign out and sign back in. Confirm a wrong clinic cannot use that account. The [host-only session](../decisions/0023-portal-sessions.md) is disposable. Local and Dev logins do not carry over. Record the tested commit and outcome without credentials. Ask for user acceptance before merge. Repeat the journey independently in Dev after promotion.

For [patient booking](web-delivery.md#patient-booking), compare all three clinician rows and their available times. Review the earliest time across the clinic, book it, reload and cancel. A new API rollout replaces the preview database. Create a fresh synthetic account after the update.

The shared gateway must recognize [both short portal paths](web-delivery.md#browser-routes-and-saved-links) before testing the Web image. It forwards the exact `/patient` and `/clinician` pages, `/portraits/` and older `/app` links to Web. Verify that redirects keep the private host and HTTPS port, that direct `/clinician/availability` remains an API route and that only `/api/` receives the selected session cookie.

Before changing the shared gateway, run `node scripts/platform/preview-sessions.mjs` with Docker, Helm and OpenSSL. Review the rendered diff with existing values and bump the chart version to restart Nginx. Upgrade with `helm upgrade preview-edge infra/preview-edge -n careflow-edge --reuse-values --atomic --wait` in the verified context. Check the rollout and repeat the browser test. On failure inspect release history and roll back to the last verified revision with `helm rollback preview-edge <revision> -n careflow-edge --wait`.

## Operator bootstrap

Set the Actions repository variable `PREVIEW_ZONE` to the delegated hostname, such as `preview.example.org`, without a protocol or path. The PR comment makes the hostname public. Keep the project, backend and tailnet IP in private operator configuration. Use a verified Dev context and the existing [private access controls](../decisions/0013-private-dev-ingress.md). Reserve the labels `preview` and `preview-ready`. Only the publisher may assert readiness.

- Apply [entry.yaml](../../infra/preview-platform/entry.yaml). Confirm the operator proxy belongs to the owner-only Dev tag. Record its assigned IPv4 address. Do not use a public load balancer.
- Initialize [preview-dns](../../infra/preview-dns/main.tf) with the existing protected S3 backend and project allowlist. Supply `account_id`, `zone_name` and `tailnet_ip`. Inspect a saved plan and obtain approval before applying. Delegate only the new child with the four names from `terraform output delegation`. Verify the wildcard at the parent and a recursive resolver. Re-plan the address if the Tailscale device is replaced.
- Inspect existing policies before applying [policies.yaml](../../infra/preview-platform/policies.yaml). The controller switch is cluster-wide. Verify policy endpoints and attempt a TCP connection from a throwaway Deployment to a known reachable Dev service. Stop if it connects. A standalone pod does not test the same enforcement.
- Download cert-manager from the Jetstack Helm repository using the package named in [the checksum](../../infra/preview-platform/cert-manager.sha256). Verify SHA-256 before installing release `cert-manager` in namespace `cert-manager` with [these values](../../infra/preview-platform/cert-manager.yaml). Confirm permission to use the ACME subscriber agreement. The controller uses Pod Identity and may write only challenge TXT records in the child zone.
- Install the shared gateway and create the restricted project and ApplicationSet from the verified Dev output. The domain and zone ID are operator inputs. Never publish rendered manifests. Review existing Argo health after enabling policies.

```sh
helm upgrade --install preview-edge infra/preview-edge -n careflow-edge \
  --set-string "domain=$PREVIEW_ZONE,zoneId=$(terraform -chdir=infra/preview-dns output -raw zone_id)"
kubectl -n careflow-edge wait certificate/preview-edge --for=condition=Ready --timeout=10m
terraform -chdir=infra/environments/dev output -json sandbox | node scripts/platform/preview-set.mjs | kubectl apply -f -
kubectl -n argocd get applicationset careflow-previews
```

## Diagnose and retire

Check the current PR head, both labels, image tags and ApplicationSet conditions. Public GitHub polling can be rate limited. Inspect quota, image pulls and readiness in `careflow-previews`. Confirm DNS with a public resolver if local rebinding protection filters the private address. Never bypass certificate validation. Check Certificate, Order and Challenge status before retrying issuance. Preserve port forwarding for Dev.

Unlabel previews first and verify cascading deletion. Immutable registry images persist after a PR closes. Review preview-only tags for manual removal while preserving release digests. Shared DNS, gateway, certificate controller and any extra nodes can incur costs. To retire the feature, remove the ApplicationSet and project, uninstall the gateway, remove child delegation at the parent and wait for caches to expire before seeking approval to destroy the DNS root. Remove the service and namespaces only after checking for other consumers. Do not disable cluster-wide network policy or remove shared CRDs as part of PR cleanup.
