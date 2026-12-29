# Private PR previews

## Review a change

1. Open an owner-authored PR from a trusted branch of this repository targeting main. Add `preview` only after reviewing the code and who can push. Leave `preview-ready` to automation. Forks and other authors use [kind](operations.md).
2. Wait for Cloud preflight and **Publish private preview** on the current head. The label requests the full checks. The publisher requires a successful kind rehearsal in that same preflight attempt. A skipped rehearsal publishes nothing.
3. Connect to Tailscale and use **Patient**, **Clinician** or **Open Swagger UI** in the Actions comment. The four-pod quota fits one split preview (API and three portals) or two legacy previews. Check capacity before opting in. Allow several minutes for Argo polling and startup. Retry a transient 502. Verify the [deployed revision](pr-demos.md#establish-the-recording-target) before acceptance. Use only synthetic records and test credentials.
4. Push an update. The last published link and `preview-ready` label can remain while checks run or fail. Neither proves the latest head is live. Check the full release SHA again before testing.
5. Close the PR or remove `preview` to retire it. Verify the disabled link, removal of the state paths below and cascading deletion of the Application, Deployments, Services, ConfigMap and policies. The wildcard still resolves after retirement.

## Selective publishing

The [publisher](../../.github/workflows/private-preview.yml) computes separate API and frontend fingerprints from the PR tree. See the [portal migration](portal-apps.md) for the split generator and rollback. Reuse requires a valid record and marker for this PR, matching inputs and a registry tag that still resolves to the recorded digest. Missing tags at planning time cause a rebuild. Unknown inputs force a build. Registry errors and unexpected digests stop publication. Inspect the failed run before retrying.

| Change | Images built with reusable previous inputs | Expected state |
|---|---|---|
| First publication | All | Fresh API Pod, database and queue |
| One portal only | Affected portal or legacy Web | API Pod, bookings and unexpired sessions survive |
| Shared UI only | All affected portals | API and its volume stay in place |
| Documentation only | None | All Pods stay in place and the release head advances |
| API only | API | Web stays in place. Register a new patient |
| Shared image input | All affected images | Affected Pods change and the API starts fresh |

The emulator is checked separately. The [API Pod template](../../infra/preview/templates/pod.yaml) uses the API digest and omits the changing PR revision label in record mode. PostgreSQL stores accounts, bookings and sessions on an `emptyDir` volume in that Pod. A Web rollout leaves the volume and PR host intact, so the browser can keep using an unexpired session cookie. Any API Pod replacement, including eviction, loses that volume. Compare Pod UIDs and check session expiry before diagnosing a reset.

The record of a PR is `previews/pr-<number>.json` on the `preview-state` branch. Closing the PR or removing `preview` removes it through **Retire preview release record**, which starts after **Retire private preview link** and removes every record whose PR is closed or no longer opted in. A run that fails names the record it could not decide and leaves it. The cleanup also runs daily at 03:17 UTC. To run it immediately use `gh workflow run retire-preview-record.yml --ref main`. Never edit or force-push the branch.

The writer also commits an empty marker at `rollouts/<number>/<head>/<api-digest-hex>/<web-digest-hex>/ready`. The marker and JSON change together. Cleanup handles both paths and can remove either one left behind. If JSON is damaged, leave the PR open and republish through the trusted workflow. Check that the replacement matches the head and both published digests. Never reconstruct a marker by hand.

## Rehearse locally

Run `pnpm cloud:preview-publish` with Docker, Git and Bash (Git for Windows on Windows). The lab runs the workflow build shell against synthetic files and the real allowlists. A temporary Registry listens on the Docker engine's loopback interface. A separate temporary Git remote receives the records. The lab checks actual builds and pushes for a cold start (three including the emulator), Web only (one), documentation (zero), API only (one) and shared inputs (two). It compares both recorded digests to Registry responses and removes its containers, image tags and directories. This exercises neither GitHub credentials nor ECR.

Run `pnpm cloud:preview-records` with Docker Desktop or Docker Engine, kind, kubectl, Helm, Git and curl available. The command builds the local images, creates a disposable kind cluster with a private kubeconfig and installs the pinned Argo CD Core controllers. It serves a synthetic PR list and a temporary Git repository on the kind network. It needs no cloud credentials.

The lab truncates PR 19's JSON while it stays open. Check that its Pods keep their identities and that PR 18 retains its patient session after documentation and Web changes. The API replacement resets that session. PR 18 must roll out and clean up while PR 19 is still broken. A new publication repairs PR 19. Its final closure must remove its resources even with the marker still present. The harness removes its cluster and Git server on exit.

## Protect the state writer

Keep the `dev-promotion` environment limited to the `main` branch, with the CareFlow App installed on this repository only. The record and cleanup jobs request Contents write for Git. The normal workflow token reads PRs. Never copy the private key into a branch or a repository secret.

1. Merge the App-backed writer before enforcing the new rule. Drain old runs. On an existing empty branch run `gh workflow run retire-preview-record.yml --ref main -f verify_writer=true`. This performs the normal sweep, then fast-forwards the same empty tree once. The optional check refuses an absent or populated branch. Leave it off for routine cleanup.
2. In GitHub rulesets, target exactly `refs/heads/preview-state`. Keep the existing deletion and non-fast-forward blocks with no bypass. In a separate active ruleset restrict creation and updates with the installed CareFlow App as the only always-bypass integration. Use the App ID, never the installation or bot user ID.
3. Repeat the manual verification. Confirm the new commit has the previous tip as its only parent and the tree is unchanged. Check the effective rules and the bypass lists. If the writer fails, pause publication, check the selected App, main restriction and installation permissions, and retry. If necessary disable only the new writer rule while repairing access.

## Browser acceptance

After the smoke test, follow [PR demos](pr-demos.md) for visible outcomes while the exact head is live. Finish before asking for acceptance. Closing the PR retires its recording target.

Keep a single `pr-<number>` host. Open `/patient`, `/clinician` and `/support` side by side in one browser profile. Use the [test doctor](developer.md#reusable-test-accounts). Refresh the tabs, sign out in one and confirm the others remain signed in. The gateway accepts one matching portal cookie on each scoped API request. The tabs share the same origin and database. Avoid untrusted scripts.

Before rolling out [clinic-free sign-in](../decisions/0064-clinic-free-sign-in.md), test both variants of `scripts/platform/preview-sessions.mjs` and update the shared edge under separate deployment approval. The edge must accept a patient cookie on registration (204) or a pre-visit login (202), and the matching portal cookie on workspace changes (204). It still discards unrelated cookies. The API preserves the original session deadline on rotation.

For a patient identity change, open `/patient` on the current PR host. Create a new synthetic account, refresh, sign out and sign back in. Verify that a new account can return to the service chooser. Confirm a provider, switch to another authorized clinic and verify that editing the clinic URL cannot grant access. The [host-only session](../decisions/0023-portal-sessions.md) is disposable. Local and Dev logins do not carry over. Record the tested commit and outcome without credentials. Ask for user acceptance before merge. Repeat the journey independently in Dev after promotion.

For [patient booking](web-delivery.md#patient-booking), compare all three clinician rows and their available times. Review the earliest time across the clinic, book it, reload and cancel. A new API rollout replaces the preview database. Create a fresh synthetic account after the update.

The shared gateway must recognize [both short portal paths](web-delivery.md#browser-routes-and-saved-links) before testing the Web image. It forwards the exact `/patient`, `/clinician` and `/support` pages, `/portraits/` and older `/app` links to Web. Verify that redirects keep the private host and HTTPS port, that direct `/clinician/availability` remains an API route and that only `/api/` receives the selected session cookie.

Before changing the shared gateway, run `node scripts/platform/preview-sessions.mjs` with Docker, Helm and OpenSSL. Review the rendered diff with existing values and bump the chart version to restart Nginx. Upgrade with `helm upgrade preview-edge infra/preview-edge -n careflow-edge --reuse-values --atomic --wait` in the verified context. Check the rollout and repeat the browser test. On failure inspect release history and roll back to the last verified revision with `helm rollback preview-edge <revision> -n careflow-edge --wait`.

For [video-capable previews](../decisions/0039-preview-media.md), check that both the PR hostname and its `turn-pr-N` sibling resolve to the private edge. Test a video visit with two synthetic browser contexts. Verify inbound frames, increasing audio energy and selected relay candidates on both sides. An HTTP 200 alone cannot prove TURN routing. Check that the signalling endpoint rejects an unauthenticated connection and that room management is inaccessible. A local kind preview keeps media off.

## Preview doctor

For trusted reviews, an operator can create an Opaque Secret named `careflow-preview-doctor` in `careflow-previews` with just `DOCTOR_PASSWORD` (12 to 128 printable ASCII characters excluding spaces). Use a private input stream in the verified sandbox context. Never pass the value through Git, Helm values, shell arguments or logs. Keep the Secret outside the ApplicationSet so retiring a PR leaves it intact.

Only the private preview API receives this field. A missing Secret or key keeps per-Pod generation. A present but invalid value stops startup. The local kind chart never references this Secret. Use [clinician:copy](developer.md#reusable-test-accounts) to obtain the active value. Verify login and logout with North clinic.

Treat every labeled PR and subsequent push as able to read the password. If another synthetic lab uses the same value, compromise affects both. Rotate all copies independently after suspected exposure. Update or remove the Secret between reviews. Running Pods retain their environment until replacement, which also discards their database. The other staff credentials, session keys and databases remain isolated.

## Operator bootstrap

Set the Actions repository variable `PREVIEW_ZONE` to the delegated hostname, such as `preview.example.org`, without a protocol or path. The PR comment makes the hostname public. Keep the project, backend and tailnet IP in private operator configuration. Use a verified Dev context and the existing [private access controls](../decisions/0013-private-dev-ingress.md). Reserve the labels `preview` and `preview-ready`. Only the publisher may assert readiness.

- Apply [entry.yaml](../../infra/preview-platform/entry.yaml). Confirm the operator proxy belongs to the owner-only Dev tag. Record its assigned IPv4 address. Do not use a public load balancer.
- Initialize [preview-dns](../../infra/preview-dns/main.tf) with the existing protected S3 backend and project allowlist. Supply `account_id`, `zone_name` and `tailnet_ip`. Inspect a saved plan and obtain approval before applying. Delegate only the new child with the four names from `terraform output delegation`. Verify the wildcard at the parent and a recursive resolver. Re-plan the address if the Tailscale device is replaced.
- Inspect existing policies before applying [policies.yaml](../../infra/preview-platform/policies.yaml). The controller switch is cluster-wide. Verify policy endpoints and attempt a TCP connection from a throwaway Deployment to a known reachable Dev service. Stop if it connects. A standalone pod does not test the same enforcement.
- Download cert-manager from the Jetstack Helm repository using the package named in [the checksum](../../infra/preview-platform/cert-manager.sha256). Verify SHA-256 before installing release `cert-manager` in namespace `cert-manager` with [these values](../../infra/preview-platform/cert-manager.yaml). Confirm permission to use the ACME subscriber agreement. The controller uses Pod Identity and may write only challenge TXT records in the child zone.
- Verify [writer protection](#protect-the-state-writer) and the `preview-state` branch. Drain in-flight publications before switching modes. For an existing installation, check every opted-in PR has a valid marker and matching record before switching. A PR without a marker cannot produce an Application.
- Install the shared gateway and create the restricted project and ApplicationSet from the verified Dev output. The domain and zone ID are operator inputs. Never publish rendered manifests. Review existing Argo health after enabling policies.

```sh
helm upgrade --install preview-edge infra/preview-edge -n careflow-edge \
  --set-string "domain=$PREVIEW_ZONE,zoneId=$(terraform -chdir=infra/preview-dns output -raw zone_id)"
kubectl -n careflow-edge wait certificate/preview-edge --for=condition=Ready --timeout=10m
terraform -chdir=infra/environments/dev output -json sandbox | node scripts/platform/preview-set.mjs --records | kubectl apply -f -
kubectl -n argocd get applicationset careflow-previews
```

Verify the ApplicationSet has a Matrix generator reading `preview-state` and no reconciliation error. Only then enable selective publishing with `gh variable set CAREFLOW_SELECTIVE_PREVIEWS --body true`. Keep this variable enabled on reinstalls. Omitting `--records` selects the legacy renderer, which expects two tags for every head. Confirm a real publication with the [demo verifier](pr-demos.md#establish-the-recording-target).

## Roll back selective publishing

Drain runs and pause new pushes. Prefer retiring disposable previews first, with reviewer agreement. Unset the variable with `gh variable delete CAREFLOW_SELECTIVE_PREVIEWS` to restore the full publisher. If previews remain, republish every active head through Cloud preflight and verify both legacy tags for each head before changing the renderer. Full publication can interrupt previews and reset their data. Reapply the reviewed ApplicationSet without `--records` only after those checks. Verify Argo health and the live revision before resuming reviews.

## Diagnose and retire

Check the current PR head, both labels, release record, marker and ApplicationSet conditions. Compare the Application's `careflow.dev/release-head` annotation and running digests with the published head and record. Older component build SHAs are valid on reuse. Public GitHub polling can be rate limited. Inspect quota, image pulls and readiness in `careflow-previews`. Confirm DNS with a public resolver if local rebinding protection filters the private address. Never bypass certificate validation. Check Certificate, Order and Challenge status before retrying issuance. Preserve port forwarding for Dev.

Unlabel previews first and verify cascading deletion. Immutable registry images persist after a PR closes. Review preview-only tags for manual removal while preserving release digests. Shared DNS, gateway, certificate controller and any extra nodes can incur costs. To retire the feature, remove the ApplicationSet and project, uninstall the gateway, remove child delegation at the parent and wait for caches to expire before seeking approval to destroy the DNS root. Remove the service and namespaces only after checking for other consumers. Do not disable cluster-wide network policy or remove shared CRDs as part of PR cleanup.

## Disposable notification services

Each API Pod runs a headless Temporal CLI development server (7233) and a Mailpit sink (8025 and 1025) on loopback. Only the API and worker receive `CAREFLOW_NOTIFICATIONS=local`. Older images ignore it. No Service, external SMTP relay, shared credentials or browser access to either console is provided. Inspect startup with `kubectl describe pod` in the preview namespace and check the two startup probes before investigating a rollout. Use only synthetic fixtures. Their separate scratch volumes survive container restart and disappear with the Pod, just like the preview database. The worker has extra memory headroom for workflow bundling. This setup is only for isolated reviews and kind.

## Support acceptance

On the verified PR host open `/support`. Verify the active clinic after sign-in. On a Windows machine with sandbox access run `pnpm support:copy pr-N desk` and paste the disposable password for `desk`. Replace N with the PR number. For manager controls sign out of Support, use `pnpm support:copy pr-N admin` and sign in as `admin`. These are independent per-Preview secrets. Keep passwords off the PR.

1. Register a fictional patient and publish openings as the test clinician if the day is empty. Use an in-person option less than 30 minutes away to test arrival.
2. In Schedule select an opening, choose a patient and confirm. Find the booking in Today or Patients. Reschedule before check-in and verify Activity.
3. Check in the patient, confirm the clinician sees the waiting patient and verify that changing the visit from Support is no longer available.
4. After completing a visit and simulating payment, request a billing review. Only a manager can resolve it or issue a full simulated refund. Check the outcome in the patient account.
5. Repeat at mobile width. Confirm no chart, intake, recording or consent data appears in Support.
