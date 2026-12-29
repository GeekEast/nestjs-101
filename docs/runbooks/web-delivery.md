# Build and release the Web client

For independent portal images, checks and gated migration see [Stage the standalone portals](portal-apps.md). The instructions below keep the combined Web deployment working during the transition.

## Patient identity

After installing dependencies, run `pnpm lab:patient` and start `pnpm dev:web` in another terminal. The first command keeps existing local settings, starts Compose PostgreSQL, migrates the lab database and runs the protected care lab. Stop an existing API on port 3100 first. The introductory `pnpm lab` is anonymous and has no session routes.

1. Follow **Patient portal** from the directory or open [the portal](http://127.0.0.1:5173/patient) on the printed port. Choose a clinic, a fictional display name, a handle such as `p_river` and a test password of 12–128 characters.
2. Register. The browser signs in separately and reads back the cookie session. If the second request fails, try signing in before registering again. The username is unique within the clinic. Use only synthetic data.
3. Reload to restore the account. Open the other clinic in a second tab and check that no name appears before you switch. Sign out and verify that reloading either tab requires sign-in. The lab retains the registered member.
4. Try signing in with the wrong clinic. Observe how the UI distinguishes unavailable service, bad credentials and an expired session without printing backend errors.

Use one browser profile and two tabs for the [portal flow](../decisions/0023-portal-sessions.md). The local lab separates cookies on one host. Dev adds a clinician origin. A saved clinician bookmark on the Dev Web host redirects to that private origin. The [clinic boundary](../decisions/0002-multi-tenancy.md) is enforced on the API. Changing the clinic query parameter only selects a tenant. Release the API first when coordinating independent pins. Until the new GET endpoint is available the portal reports an unavailable service. The directory and existing authentication endpoints continue to work.

## Clinician availability

1. Open `/clinician` and `/patient` in separate tabs in the same browser profile. Use `doctor` with the local `DOCTOR_PASSWORD` in the lab. Follow [operator sign-in](developer.md#reusable-test-accounts) for Dev and disposable previews.
2. Check today's totals and the next booked patient in the selected week. Use the month picker on wide screens to change weeks. On a phone tap a day to focus the list, tap again to restore the week, or use **Show empty days** to expand a sparse week. Choose a week and **Add availability**. Select a date and a free interval such as 9 am to noon. **Publish 6 slots** creates all six 30-minute times together. An overlap rejects the entire change. Sydney clock changes skip nonexistent times and distinguish repeated ones by zone. The end time is exclusive.
3. In the patient tab, register a synthetic patient at the same clinic and book a time with that clinician. Refresh the clinician schedule. Check the booked name appears without a withdrawal action. Cancel as the patient, refresh as the clinician and withdraw the released time. Refresh as the patient to confirm it disappeared.
4. Sign out of the patient tab and reload the clinician calendar. Verify the clinician remains signed in. Sign the patient back in and repeat in reverse.
5. Simulate a stale view by leaving a withdrawal dialog open while the patient books. Confirm the conflict and reload. A lost response calls for checking the schedule before retrying. No write is replayed automatically.

The weekly view reads seven Sydney dates from PostgreSQL. The API takes the practitioner and clinic from the verified session. Slot edits write audit records in the same transaction. Appointment facts, outbox delivery and patient bookings continue through the existing appointment commands. See [ADR 0003](../decisions/0003-postgresql.md) for rollout and rollback.

### Returning to a portal

Run `pnpm test:ui navigation.spec.mjs`. The browser checks Patient, Clinician and Support with delayed reads on desktop and mobile. Switch sections, use Back and Forward and reload the destination. Only the reload should request another document or restore the session. During navigation the current tab, header position and address should agree. A cached list can refresh in place. A different signed-in member must never see it.

Switch to a calendar tab during a booking review or while editing a range, then return. All three portals hide protected details while verifying the session. Drafts live in memory only. The same clinic, role and member must be verified before the schedule is reloaded. A stale move or unavailable slot requires a fresh selection. The range editor checks overlaps again on refresh. Switching weeks discards its draft. Sign-out, a failed session check or a changed actor clears the workspace. Reloading the page starts over.

## Consultation waiting room

1. Open `/patient` and `/clinician?view=waiting` at North clinic. In the local lab or PR preview book **Dr Mia Chen** and sign in as `doctor` on the clinician tab. Use synthetic details only. In Dev use a slot published by that clinician.
2. Choose **Check in**. Any scheduled visit works for this exercise, including a future one. Check that **Leave waiting room** keeps the appointment. Check in again. The **Waiting room** link in each workspace restores the current room.
3. The clinician sees assigned arrivals in appointment order. Choose **Call patient** and switch tabs. Expect the patient to see the call within one refresh. **Release call** clears an unattended arrival so someone else can be called. The patient can check in again.
4. Choose **Start consultation**, enter fictional internal notes under **Clinical note**, switch to **For patient** for the summary, then choose **Save draft**. Reload to verify the saved chart. Unsaved edits are local to this page. Use one editor per visit. **Complete consultation** closes the chart and creates one simulated invoice. Confirm the patient's open room reports completion.
5. Repeat with two patients or two clinician tabs. A second call must fail while another is active. Reschedule a called appointment before starting. The earlier check-in must disappear without showing a completed visit.

Visible room tabs poll the API every five seconds, more often during transcription. **Refresh** requests an immediate read. If a response is lost, check the current state before retrying. Closing a tab does not withdraw a check-in. Video requires an explicit join. Check-in has no automatic timeout or background notification.

### Clinical workspace

1. Start a video consultation in **Split view**. Follow the [two-browser exercise](video.md) to join. Start an internal note, choose a template and check the submitted **Intake**. Change to **Video focus** and use **Open notes**. Verify both calls stay connected and the private text survives. Layout changes do not save work. Leaving the page can lose unsaved text.
2. With patient permission, check the latest speech. **View all** expands the available temporary window, not a permanent transcript. In **Chart focus** compare the draft and speech side by side on a wide screen. On phones the editor comes first. For in-person visits the two available layouts keep the same room microphone. No video controls are offered.
3. Preview uses local speech. Review excerpts or fill the worksheet manually. With a provider draft, expand the original sources. **Find in draft** only selects a unique original passage in an unchanged draft. After editing, compare against the original wording. Test withdrawal while viewing a different panel. Unadded speech and suggestions should disappear. Reviewed text already added to internal notes should stay.
4. Save a draft, resolve any pending prescription and open **Complete consultation**. Confirm the patient preview includes the summary and optional follow-up but excludes private text. End video separately if needed. Ending video clears temporary speech and suggestions without completing the appointment.

### Stripe Sandbox

Use a dedicated test sandbox with synthetic accounts. Local labs, CI and PR Preview default to simulation. [Private Dev](operations.md#private-dev-payments) uses hosted checkout. Keep credentials out of Web, CI, screenshots, logs and shell history.

1. Run `stripe login` and select only the sandbox. Verify test mode with `stripe whoami`. Create a restricted test key with Checkout Sessions write permission in that sandbox. Use the [Stripe CLI](https://docs.stripe.com/cli/listen) with `stripe listen --events checkout.session.completed,checkout.session.expired --forward-to http://127.0.0.1:3100/webhooks/stripe`. Leave the listener running.
2. Run `pnpm run setup`. In the API process environment or ignored root `.env`, set `BILLING_MODE=stripe-sandbox`, `PATIENT_ORIGIN=http://127.0.0.1:5173`, `STRIPE_SECRET_KEY` (restricted test key) and `STRIPE_WEBHOOK_SECRET` (listener signing secret). Start `pnpm lab:patient` and separately `pnpm dev:web`. Use the exact configured origin.
3. Complete a synthetic visit. Open **Billing**, review the amount and select **Pay now** and confirm the amount. Use only [Stripe test cards](https://docs.stripe.com/testing) and a fictional email. Try a decline or cancel. The amount stays due. **Pay now** retrieves the same session and can resume checkout. After a successful test payment, verify **Paid** and one `payment.stripe_sandbox` audit entry. A refresh reads local status. A missing callback requires another **Pay now** confirmation.
4. For a timeout retry the same invoice against the same sandbox. If Stripe reports expiry, review again to start a fresh attempt. Never clear reservations manually. Resolve outstanding sessions before stopping the listener, removing the test settings, expiring temporary keys and restarting the API. See [ADR 0033](../decisions/0033-payment-provider.md).

### Patient billing and payments

Use a synthetic patient and the assigned clinician in the same clinic. This lab records simulated full payments only. Never enter payment details.

1. Open **Billing** from the patient appointment screen. A new patient has no invoices. Finish a consultation in the [waiting room](#consultation-waiting-room). Return to **Billing** from the completed room or **Visit history**. Confirm the clinician, Sydney appointment time and amount match the completed visit.
2. Select **Pay now** in two tabs. Dismiss one dialog with Escape. Reload and check the invoice is still due. Confirm in both tabs. Each should show the same paid invoice on refresh. Only one payment audit entry should exist.
3. Reload after a lost response. The page reads the current invoices before offering another attempt. Retry a failed read with **Try again**. A paid or refunded row has no payment action. Empty and unavailable states must remain distinct.
4. Sign in as another synthetic patient. Verify the first patient's invoices are absent. Check the [finance exercise](../labs.md#5-model-a-consultation) for staff-only actions.

Roll out the API before Web. Older Web clients can ignore the added endpoints. With an older API the new list can be unavailable. Roll back Web independently. No schema change, payment provider or data replay is required.

### Prescription requests and decisions

1. Start a consultation with the same two tabs. As the patient, choose **Request review** and confirm **Send request**. This is optional and available once per active visit.
2. Refresh the clinician room. Save a draft with a summary. **Complete consultation** stays disabled while the request is pending. Confirm **Approve** or **Decline** after checking the patient name.
3. Check the patient sees the final decision immediately on refresh, without internal notes or draft text. Complete the visit and open **Visit history** on both tabs. Repeat on another visit for the opposite outcome.

This simulation never issues a prescription. There is no medication, dose or pharmacy workflow. If another tab acted first, check the latest state before taking any further action.

#### Review speech and verify evidence

1. During a synthetic consultation, obtain the correct grant, then open **Review transcript** after two statements finish. Change a word and set the speaker for one statement. Exclude and restore another. Check that the live microphone labels and captured wording stay intact. New speech must wait for **Include latest**.
2. Prepare a local worksheet on Preview. With a provider fixture, create a draft and put the cursor inside a unique section. Check the linked excerpts against the captured words. Edit the draft. Inline links must disappear while the source list retains the original wording. Check **Revise transcript** and regenerate after the server cooldown. Never send provider credentials to Preview.
3. **Add to internal notes** only after reviewing. Confirm the separate patient summary is unchanged. When another statement arrives, **Review new speech** starts after the last added range. Save the private notes explicitly. The cursor is local to this session and does not guarantee every statement was included.
4. In the Web tests, check the rolling-window warning and expired review. Withdrawing consent must remove the review and draft, including when another panel is open. Never copy raw speech into an issue or log.

## Patient medical record

1. Create a synthetic patient in North clinic. Open **My health** from appointments. Expect an unreviewed allergy status. Sign into the clinician portal separately and start an assigned consultation.
2. Type an unsaved internal note and open **Patient record**. Add a fictional allergy with a reaction. Mark it reported. Save, expand **Full record** and close. The allergy strip updates and the note stays in place. A saved entry is already visible to the patient.
3. Reopen and edit the entry. Confirm it, giving a reason. Check both revisions using the history control. Record a condition and medicine. Stop the medicine in a later revision. Filter **Timeline** by activity, time and clinician.
4. Complete the visit with a public summary. Start a second consultation at this clinic with another clinician. Verify the earlier summary and current entries appear without the original private note. The previous clinician no longer has record access through the completed visit.
5. In **My health → Sharing**, join South clinic. Sign in there with the original credentials. The new record starts empty. If the username already exists, use a fresh synthetic account. Never merge by name.
6. Grant access from North. During a South consultation, use **Refresh record** to see confirmed active entries in a read-only section. Check that previous visits, stopped medicines and unverified entries stay private. Stop sharing from North and refresh again. The shared section disappears.

Do not place real clinical data in these exercises. An empty list, a failed request and an explicit negative allergy review must remain distinct.

## Prepare for a visit

1. Book a synthetic visit. Choose **Prepare for your visit** and save a draft. Reload, continue editing and share it. Only **Reason for visit** is required to share. Check-in also works without preparation.
2. Save a new private draft. Move the appointment and check in. The assigned clinician sees the last shared reason and can expand **Patient answers** before calling. Verify the new draft is absent.
3. Start the consultation. Late submissions must fail. Complete the visit and expand the answers in both histories. A new booking starts empty. For a conflict, edit one intake from two patient tabs. The second save must offer a reload without replaying the write.

## Visit history and consultation summary

1. Start a synthetic consultation as above. Type different text in **Internal notes**, **Consultation summary** and **Follow-up instructions**. Save the draft. Reload the clinician tab and check all three fields. Keep the patient tab open. It must not show draft text.
2. Choose **Complete consultation** to review the patient preview. Check that the internal notes are absent. Go back to edit, save again, then confirm completion. The chart is now read-only. A summary is required in Web. Follow-up is optional.
3. Choose **Visit history** in either portal or use `?view=history`. Expand a row to read the summary. Only the assigned clinician sees internal notes. Visits appear in completion order. The appointment time may be different in this training exercise. Historical visits without a summary show that it was unavailable.
4. In the patient portal choose **Book again** to filter current openings to the same clinician. The normal booking review and conflict checks still apply.
5. For a conflict exercise open the same active visit in two clinician tabs. Save a change in the second tab and confirm the older preview in the first. The server rejects it. Check for unsaved edits before reloading to read the saved version. Never retry a lost write automatically.

See [ADR 0024](../decisions/0024-visit-summary.md) for the API compatibility boundary. Check both deployments before using this feature in Dev.

## Patient booking

In care and cloud, start with **General consultation**. Check the AUD fee. Choose **Video**, **Phone** or **In person** and a location. North offers Harbour and Park. South offers River. Only compatible openings appear. A specific clinician stays selected when changing type. The history shortcut preselects the original doctor and active option. Review the latest fee and practice address. Video and phone describe the appointment only. No media session starts.

For [practice discovery](../decisions/0036-practice-discovery.md), select **In person** and **Find a practice** in North. Search for `2067`, choose **Chatswood, NSW 2067** and select **Within 5 km**. Park is nearby. Change to 10 km to include Harbour. Sort by earliest, then choose a practice to refresh its calendar. Try a different clinician, decline location access and search by practice name. Use only synthetic browser coordinates for tests. The most recent completed in-person practice is a shortcut when still offered. Distances are approximate and availability is checked again when booking.

For a shared-capacity exercise, publish Video, Phone and one practice on a single interval in the clinician portal. Book an in-person appointment and check that the same start disappears from both remote lists for that clinician. Move to another time at that practice. Confirm the appointment keeps its price and address. Cancel to release all offered modes. Legacy visits can only move to unspecified openings.

1. Run the patient lab above or open a disposable PR preview. Each clinic starts with three fictional clinicians and five openings per clinician across two days. One time overlaps to exercise the patient conflict rule. In Dev, publish a future hybrid opening with **Add availability** in the clinician portal.
2. Sign in. Home and saved links with `view=appointments` open **My visits** when an appointment is scheduled. Otherwise they open **Book a visit**. Use `view=book` and `view=visits` to open either directly. Search **By clinician**, select a row, then change clinicians and check the selected time clears. **View times** loads a filtered schedule even when the current page has no match. Return to **By time**, pick a Sydney day and try **Select earliest**. Week arrows move within the loaded times. Use the paging buttons to fetch more. Review the patient, clinic, clinician, date and fee before confirming. On a phone the review action stays above navigation while scrolling. Reload and check **Next appointment**, then try **Book another visit**. Completed consultations appear under **Past visits** with a shortcut to book again.
3. In separate browser profiles, have two synthetic patients review the same opening. Confirm one first. The other must see a conflict and fresh availability. The database decides who booked the slot. A lost response triggers a fresh read without resubmitting the change. If the read fails, retry the read and check the scheduled visits before taking further action.
4. Cancel the scheduled appointment and refresh the other profile. Check that the slot returns. Repeat with a different clinic and verify no appointments carry over.

In environments with patient notifications, open the bell to check unread changes. Turn off reminders, return to booking and check the review reflects that preference. Confirmations and cancellations still appear in the inbox. Email copies stay in the demo mail sink. A missing inbox must not prevent booking.

The API prepares sample schedules only with a loopback database and `care --sample-schedule` (the patient lab), `clinics --sample-schedule` (scheduling only) or `cloud` with `PREVIEW_ROLE=api` (the preview). Startup skips clinicians with future slots, including booked ones. The third clinician has no staff login. Schedules and bookings remain in PostgreSQL.

### Reschedule a visit

1. Under the booked time, choose **Reschedule** on a future visit. Only the current clinician's openings are shown. **Keep current time** discards the selection without writing.
2. Choose another time, then **Review change**. Verify the two Sydney dates and times before confirming. Reload to check the new time. The original slot is released in the same transaction. The appointment ID stays the same.
3. Try the [two-tab exercise](../labs.md). A stale review or occupied slot triggers a schedule refresh. After a lost response, verify the portal checks the latest appointment ID, next version, clinician and target slot. **Check again** retries the read only. A later edit stays visible without claiming that the original move succeeded. A missing scheduled visit alone cannot prove a cancellation. Never cancel the visit to retry a move.

The portal sends `slotId` and `expectedVersion` in the same request. A pre-upgrade API rejects the unknown field. Deploy the API first where possible and verify both independent release records. Older clients may still omit the version. Never retry by dropping it.

The portal reads the existing practitioner, slot and appointment APIs. Languages are optional so the Web and API images can roll independently. Revert the Web release record to remove the entry point.

Nginx serves the synthetic portrait sheet under `/portraits/` with revalidation. The browser loads it from the Web origin even when the bundles use CloudFront. Only hashed JS and CSS enter the CDN inventory.

## Local booking design preview

Run `pnpm dev:web` and open [the appointment preview](http://127.0.0.1:5173/design.html) on the printed port. No backend is needed. Choose a practitioner, compare the week and confirm a visit. Cancel from My appointments and check that the slot reappears. The [design system guide](../engineering/design-system.md) describes the shared components, visual checks and Storybook.

The portraits and schedules are synthetic. Times use Sydney local time. Reloading clears every visit. Vite serves this separate HTML entry during development only. The release build serves the API directory and patient portal.

## Local exercise

Run `pnpm install --frozen-lockfile`, start `pnpm lab` and run `pnpm dev:web` in a second terminal. Open the printed loopback URL. Search the live API directory for appointments. Select an endpoint to inspect it in Swagger. Use only synthetic inputs. Stop the API and reload the directory to exercise its unavailable state. Restart and retry.

```mermaid
flowchart LR
  Vite --> Dist[dist with hashed assets]
  Dist --> Web[Web image by digest]
  Web --> Nginx[Nginx on EKS]
  Web -->|extract without execution| S3[Private S3 assets]
  Browser -->|HTML and API| Nginx
  Nginx -->|strip /api prefix| Nest[NestJS API]
  Browser -->|optional production JS and CSS| CF[CloudFront]
  CF -->|signed origin requests| S3
```

Use `pnpm build:web` for static output and `pnpm image:web` for a clean container build. Local Vite proxies `/api/` and `/docs` to the lab. Nginx also passes legacy API paths through so Swagger can exercise the same endpoints. Keep missing assets as 404s. Make HTML and API responses non-cacheable. Only fingerprinted files receive a long immutable lifetime.

### Browser routes and saved links

| Destination | Canonical path | Older links |
|---|---|---|
| API directory | `/` | `/app`, `/app/`, `/app/directory` |
| Patient portal | `/patient` | `/app/patient` |
| Clinician workspace | `/clinician` | `/app/clinician` |
| [Support portal](#support-in-dev) | `/support` | None |
| Synthetic portraits | `/portraits/practitioners.webp` | `/app/portraits/practitioners.webp` |

Vite and Nginx return relative HTTP 308 redirects with `Cache-Control: no-store`. The original query string is preserved. Browsers keep the fragment when the redirect has none. Check `/app/patient?clinic=south&view=appointments#my-visits` and a clinician bookmark with a `week` parameter. Reload the resulting short URL and confirm the selected clinic.

Match the exact portal paths with an optional trailing slash. Keep `/clinician/availability` and `/patients` on the API, including Swagger requests. Browser code uses `/api/` for sessions and data. The directory and portals share one origin and the existing private access controls.

## Dev and review environments

Run `pnpm cloud:check` with Docker, Helm, kind and kubectl. It deploys both charts and switches Web from a synthetic CDN hostname to local URLs. It checks that the backend Deployment generation stays fixed. `pnpm cloud:preview` also exercises the isolated PR database and opens the local Web tunnel. Review [private PR access](private-previews.md) before enabling an owner preview.

1. Use the Dev backend and the verified cluster context from [Dev delivery](dev-delivery.md). Render the additional Web project and ApplicationSet with the same registry input. Inspect the destination, image template and Git file path before applying. Keep rendered data out of Git.
2. Install the updated [preview edge](../../infra/preview-edge) using its existing private values, then reconcile the two-source preview ApplicationSet using [the preview procedure](private-previews.md). Preserve the owner-only Tailscale tag and the existing API and Grafana routes.
3. [Publish Web](../../.github/workflows/publish-web.yml) runs for Web sources, chart and shared build inputs. It creates a PR for `infra/environments/dev/web-release.json`. The [Dev publisher](dev-delivery.md) checks the ancestor, registry digest and exact diff and automatically merges after all required checks pass. The backend record stays untouched. Revert the Web record alone to roll back.
4. Check the application, Deployment, API directory and authenticated boundary. Verify the API generation and image digest stayed fixed. For private access use `careflow-dev-web` on the tailnet. Fall back to a loopback tunnel if needed.

```sh
terraform -chdir=infra/environments/dev output -json sandbox | node scripts/platform/release.mjs --gitops --web | kubectl --context "$CTX" apply -f -
kubectl --context "$CTX" -n argocd get application careflow-web
kubectl --context "$CTX" -n careflow rollout status deployment/careflow-web
kubectl --context "$CTX" -n careflow port-forward --address=127.0.0.1 svc/careflow-web 18080:8080
```

Stop the Web ApplicationSet before the Application during teardown. Check for preserved resources and the separate Web ingress before removing workloads. Never remove the shared registry as part of a Web rollback.

### Support in Dev

Set `CTX` to the verified Dev context and run only the `kubectl` port-forward command above. Keep the process running and open [Support](http://127.0.0.1:18080/support?clinic=north) on the same machine. Use the Dev reception or manager account. The preview password command only targets temporary PR accounts. Stop the tunnel with Ctrl+C.

The dedicated Patient and Clinician hosts reject Support login. If the login page loads but authorization fails, check the origin and role before changing credentials. Repeat the [Support exercise](private-previews.md#support-acceptance) with synthetic data. For Dev use [Stripe Sandbox](#stripe-sandbox), request a review as reception and close it as a manager. The invoice must remain paid. Exercise simulated refunds only in a simulation environment.

## Optional production CDN

Production has no active deployment pipeline. Keep `cdnHost` empty until a production operator verifies these steps. The [separate Terraform root](../../infra/web-cdn/main.tf) has its own S3 state key. Use a production backend with an independent allowlist, verify the production identity and review a saved plan with the project owner. Applying requires separate approval. The regional origin stays in Sydney. CloudFront uses its default TLS hostname. Storage, requests and delivery may incur costs.

- Test with `terraform -chdir=infra/web-cdn init -backend=false -lockfile=readonly` and `terraform -chdir=infra/web-cdn test` in a clean checkout. These tests use a mock provider.
- Promote the reviewed Web image to the production registry with its manifest digest preserved. Verify the recorded digest first. Use temporary credentials limited to reading that image and reading and conditionally putting objects under the approved asset prefix. Verify the bucket name and owner. Do not use Dev credentials.
- With the approved root initialized, run the following operator step **before** setting the production Web chart's `image` and `cdnHost`. Use a digest reference in `WEB_IMAGE`. The helper extracts the image without executing it. It rejects unrecognized filenames and differing bytes at an existing key. It verifies the response body, immutable caching, MIME and CORS through CloudFront. This command writes production assets.

```sh
terraform -chdir=infra/web-cdn output -json cdn | node scripts/platform/web-assets.mjs publish "$WEB_IMAGE"
```

- Confirm anonymous reads from S3 are denied. Check CloudFront allows only the intended JS and CSS bundles. Inspect the bundle contents for private information before publication. A public URL remains public even after the HTML stops linking to it.
- On failure keep the prior digest. Retry the same upload safely. For a CDN outage clear `cdnHost` on the same image and reload. Retain old keys for cached clients and rollback. No automated asset deletion or invalidation is required. Review storage and retention before dedicated CDN teardown.
