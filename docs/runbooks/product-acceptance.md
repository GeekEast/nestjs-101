# Portal acceptance journeys

Use synthetic data and test both desktop and mobile. Start with the [local patient lab](local-development.md#patient-and-clinician-lab), a [private Preview](private-previews.md) or the [authorized Dev checks](dev-portals.md). Use the [acceptance gates](../engineering/conventions.md#product-feature-acceptance) for recording, review and release.

| Role | Start here | Check a boundary |
|---|---|---|
| Patient | [Sign in](#patient-identity), [book](#patient-booking), [prepare](#prepare-for-a-visit) | [Reschedule](#reschedule-a-visit) and [sharing](#patient-medical-record) |
| Clinician | [Publish openings](#clinician-availability), [call a patient](#consultation-waiting-room) | [Private notes](#clinical-workspace) and [visit history](#visit-history-and-consultation-summary) |
| Support | [Day book and arrivals](#support) | [Desk and manager permissions](private-previews.md#support-acceptance) |
| All | [Navigation and returning sessions](#returning-to-a-portal) | Sign out and verify isolation |

## Visit files

Use the [local Inbox exercise](clinical-files.md#exercise-the-decision) to verify both upload directions, approval, rejection, withdrawal and denial for other members. Repeat with [dedicated identities in private Dev](clinical-files.md#private-dev). Preview stays disabled.

## Patient identity

For first enrollment use a fresh identity. Local and Preview use passwords. On Dev, follow the [hosted signup exercise](hosted-login.md#patient-self-service) with a synthetic Google identity. Routine [Dev test accounts](dev-portals.md) already have memberships.

1. In the local lab, open [Patient](http://127.0.0.1:5173/patient) on the printed port. Register a fictional name, a unique handle such as `p_river` and a test password of 12–128 characters. On hosted signup, confirm the display name. At this point verify there is a restricted profile with no clinic membership. If the response is lost, sign in before retrying.
2. Sign out and return before choosing care. Select a service and visit type. Search a practice by suburb or postcode for an in-person appointment. Confirm the provider and fee. An empty clinic record is created before you pick a time.
3. Under **Book**, open **All services and locations** and choose the other clinic. Confirm that previous appointments stay in the original clinic and sharing is off. Switch back using the clinic name in the header.
4. Open two tabs of one portal. Switch clinics, check the old tab cannot use the previous membership, then sign out. Reload both tabs. Changing the URL alone cannot grant a membership. See [the identity decision](../decisions/0064-clinic-free-sign-in.md).

Local and Preview separate [portal cookies](../decisions/0023-portal-sessions.md) on one host. Dev uses a dedicated origin for each portal. Confirm that a saved clinician bookmark on the Dev patient host redirects to the private clinician origin. The API enforces the [clinic boundary](../decisions/0002-multi-tenancy.md).

## Follow-up and recall

Use three sessions at one clinic and fictional details. Keep appointment bookings and plan requests distinct.

1. Publish at least two future openings for the clinician. Book one as a patient, check in, call and start the visit. Save a draft with separate internal notes and patient instructions.
2. Choose **Complete consultation**, enable **Request a follow-up** and review the dates and options. Confirm once. Check **Visit history → Follow-ups**. Verify the new plan has no reserved slot.
3. Open **My visits** as the patient. Check that only shared instructions appear. Ask for booking help. In **Support → Today → Follow-ups**, confirm that reception sees operational details only. Log a callback or a request for clinician review.
4. Choose **Find a time**. Review the fee, clinic, clinician and location. Verify the warning when choosing a time outside the window. Confirm once and refresh the patient view. Reschedule the appointment and then cancel it. The plan must reopen.
5. Decline the reopened plan. Check that reminders stop and only the requesting clinician can reopen it by confirming patient agreement. Withdraw it there. Confirm an unrelated clinic cannot see the plan.
6. Run `pnpm notifications:infra` and `pnpm test:notifications` locally for worker recovery and captured mail. Test a due plan using a custom range starting today. No production recipients or calls.

## Patient booking

In care and cloud, start with **General consultation**. Check the AUD fee. Choose **Video**, **Phone** or **In person** and a location. North offers Harbour and Park. South offers River. Only compatible openings appear. A specific clinician stays selected when changing type. The history shortcut preselects the original doctor and active option. Review the latest fee and practice address. Booking a remote visit does not start a media session.

For [practice discovery](../decisions/0036-practice-discovery.md), select **In person** and **Find a practice** in North. Search for `2067`, choose **Chatswood, NSW 2067** and select **Within 5 km**. Park is nearby. Change to 10 km to include Harbour. Sort by earliest, then choose a practice to refresh its calendar. Try a different clinician, decline location access and search by practice name. Use only synthetic browser coordinates for tests. The most recent completed in-person practice is a shortcut when still offered. Distances are approximate and availability is checked again when booking.

For a shared-capacity exercise, publish Video, Phone and one practice on a single interval in the clinician portal. Book an in-person appointment and check that the same start disappears from both remote lists for that clinician. Move to another time at that practice. Confirm the appointment keeps its price and address. Cancel to release all offered modes. Legacy visits can only move to unspecified openings.

1. Start the [patient lab](local-development.md#patient-and-clinician-lab) or open a disposable PR preview. Each clinic starts with three fictional clinicians and five openings per clinician across two days. One time overlaps to exercise the patient conflict rule. In Dev, publish a future hybrid opening with **Add availability** in the clinician portal.
2. Sign in. Home and saved links with `view=appointments` open **My visits** when an appointment is scheduled. Otherwise they open **Book a visit**. Use `view=book` and `view=visits` to open either directly. Search **By clinician**, select a row, then change clinicians and check the selected time clears. **View times** loads a filtered schedule even when the current page has no match. Return to **By time**, pick a Sydney day and try **Select earliest**. Week arrows move within the loaded times. Use the paging buttons to fetch more. Review the patient, clinic, clinician, date and fee before confirming. On a phone the review action stays above navigation while scrolling. Reload and check **Next appointment**, then try **Book another visit**. Completed consultations appear under **Past visits** with a shortcut to book again.
3. In separate browser profiles, have two synthetic patients review the same opening. Confirm one first. The other must see a conflict and fresh availability. The database decides who booked the slot. A lost response triggers a fresh read without resubmitting the change. If the read fails, retry the read and check the scheduled visits before taking further action.
4. Cancel the scheduled appointment and refresh the other profile. Check that the slot returns. Repeat with a different clinic and verify no appointments carry over.

In environments with patient notifications, open the bell to check unread changes. Turn off reminders, return to booking and check the review reflects that preference. Confirmations and cancellations still appear in the inbox. Email copies stay in the demo mail sink. A missing inbox must not prevent booking.

The API prepares sample schedules only with a loopback database and `care --sample-schedule` (the patient lab), `clinics --sample-schedule` (scheduling only) or `cloud` with `PREVIEW_ROLE=api` (the preview). Startup skips clinicians with future slots, including booked ones. The third clinician has no staff login. Schedules and bookings remain in PostgreSQL.

### Reschedule a visit

1. Under the booked time, choose **Reschedule** on a future visit. Only the current clinician's openings are shown. **Keep current time** discards the selection without writing.
2. Choose another time, then **Review change**. Verify the two Sydney dates and times before confirming. Reload to check the new time. The original slot is released in the same transaction. The appointment ID stays the same.
3. Try the [two-tab exercise](../labs.md). A stale review or occupied slot triggers a schedule refresh. After a lost response, verify the portal checks the latest appointment ID, next version, clinician and target slot. **Check again** retries the read only. A later edit stays visible without claiming that the original move succeeded. A missing scheduled visit alone cannot prove a cancellation. Never cancel the visit to retry a move.

The portal sends `slotId` and `expectedVersion` in the same request. A pre-upgrade API rejects the unknown field. Deploy the API first where possible and verify the API and Patient release records. Older clients may still omit the version. Never retry by dropping it.

## Prepare for a visit

1. Book a synthetic visit. Choose **Prepare for your visit** and save a draft. Reload, continue editing and share it. Only **Reason for visit** is required to share. Check-in also works without preparation.
2. Save a new private draft. Move the appointment and check in. The assigned clinician sees the last shared reason and can expand **Patient answers** before calling. Verify the new draft is absent.
3. Start the consultation. Late submissions must fail. Complete the visit and expand the answers in both histories. A new booking starts empty. For a conflict, edit one intake from two patient tabs. The second save must offer a reload without replaying the write.

## Clinician availability

1. Open `/clinician` and `/patient` in separate tabs in the same browser profile. Use `doctor` with the local `DOCTOR_PASSWORD` in the lab. Follow [operator sign-in](developer.md#reusable-test-accounts) for Dev and disposable previews.
2. Check today's totals and the next booked patient in the selected week. Use the month picker on wide screens to change weeks. On a phone tap a day to focus the list, tap again to restore the week, or use **Show empty days** to expand a sparse week. Choose a week and **Add availability**. Select a date and a free interval such as 9 am to noon. **Publish 6 slots** creates all six 30-minute times together. An overlap rejects the entire change. Sydney clock changes skip nonexistent times and distinguish repeated ones by zone. The end time is exclusive.
3. In the patient tab, choose a service at the same clinic as the clinician and book a time with that clinician. Refresh the clinician schedule. Check the booked name appears without a withdrawal action. Cancel as the patient, refresh as the clinician and withdraw the released time. Refresh as the patient to confirm it disappeared.
4. Sign out of the patient tab and reload the clinician calendar. Verify the clinician remains signed in. Sign the patient back in and repeat in reverse.
5. Simulate a stale view by leaving a withdrawal dialog open while the patient books. Confirm the conflict and reload. A lost response calls for checking the schedule before retrying. No write is replayed automatically.

The weekly view reads seven Sydney dates from PostgreSQL. The API takes the practitioner and clinic from the verified session. Slot edits write audit records in the same transaction. Appointment facts, outbox delivery and patient bookings continue through the existing appointment commands. See [ADR 0003](../decisions/0003-postgresql.md) for rollout and rollback.

## Consultation waiting room

1. Open `/patient` and `/clinician?view=waiting` at North clinic. In the local lab or PR preview book **Dr Mia Chen** and sign in as `doctor` on the clinician tab. Use synthetic details only. In Dev use a slot published by that clinician.
2. As the patient, choose **Check in** for a scheduled visit, including a future one. Staff check-in has a separate [time and mode restriction](#support). Check that **Leave waiting room** keeps the appointment. Check in again. The **Waiting room** link in each workspace restores the current room.
3. The clinician sees assigned arrivals in appointment order. Choose **Call patient** and switch tabs. Expect the patient to see the call within one refresh. **Release call** clears an unattended arrival so someone else can be called. The patient can check in again.
4. Choose **Start consultation**, enter fictional internal notes under **Clinical note**, switch to **For patient** for the summary, then choose **Save draft**. Reload to verify the saved chart. Unsaved edits are local to this page. Use one editor per visit. **Complete consultation** closes the chart and creates one simulated invoice. Confirm the patient's open room reports completion.
5. Repeat with two patients or two clinician tabs. A second call must fail while another is active. Reschedule a called appointment before starting. The earlier check-in must disappear without showing a completed visit.

Visible room tabs poll the API every five seconds, more often during transcription. **Refresh** requests an immediate read. If a response is lost, check the current state before retrying. Closing a tab does not withdraw a check-in. Video requires an explicit join. Check-in has no automatic timeout or background notification.

### Clinical workspace

1. Start a video consultation in **Split view**. Follow the [two-browser exercise](video.md) to join. Start an internal note, choose a template and check the submitted **Intake**. Change to **Video focus** and use **Open notes**. Verify both calls stay connected and the private text survives. Layout changes do not save work. Leaving the page can lose unsaved text.
2. With patient permission, check the latest speech. **View all** expands the available temporary window, not a permanent transcript. In **Chart focus** compare the draft and speech side by side on a wide screen. On phones the editor comes first. For in-person visits the two available layouts keep the same room microphone. No video controls are offered.
3. Preview uses local speech. Review excerpts or fill the worksheet manually. With a provider draft, expand the original sources. **Find in draft** only selects a unique original passage in an unchanged draft. After editing, compare against the original wording. Test withdrawal while viewing a different panel. Unadded speech and suggestions should disappear. Reviewed text already added to internal notes should stay.
4. Save a draft, resolve any pending prescription and open **Complete consultation**. Confirm the patient preview includes the summary and optional follow-up but excludes private text. End video separately if needed. Ending video clears temporary speech and suggestions without completing the appointment.

### Review speech and verify evidence

1. During a synthetic consultation, obtain the correct grant, then open **Review transcript** after two statements finish. Change a word and set the speaker for one statement. Exclude and restore another. Check that the live microphone labels and captured wording stay intact. New speech must wait for **Include latest**.
2. Prepare a local worksheet on Preview. With a provider fixture, create a draft and put the cursor inside a unique section. Check the linked excerpts against the captured words. Edit the draft. Inline links must disappear while the source list retains the original wording. Check **Revise transcript** and regenerate after the server cooldown. Never send provider credentials to Preview.
3. **Add to internal notes** only after reviewing. Confirm the separate patient summary is unchanged. When another statement arrives, **Review new speech** starts after the last added range. Save the private notes explicitly. The cursor is local to this session and does not guarantee every statement was included.
4. In the Web tests, check the rolling-window warning and expired review. Withdrawing consent must remove the review and draft, including when another panel is open. Never copy raw speech into an issue or log.

### Prescription requests and decisions

1. Start a consultation with the same two tabs. As the patient, choose **Request review** and confirm **Send request**. This is optional and available once per active visit.
2. Refresh the clinician room. Save a draft with a summary. **Complete consultation** stays disabled while the request is pending. Confirm **Approve** or **Decline** after checking the patient name.
3. Check the patient sees the final decision immediately on refresh, without internal notes or draft text. Complete the visit and open **Visit history** on both tabs. Repeat on another visit for the opposite outcome.

This simulation never issues a prescription. There is no medication, dose or pharmacy workflow. If another tab acted first, check the latest state before taking any further action.

## Visit history and consultation summary

1. Start a synthetic consultation from the [waiting room](#consultation-waiting-room). Type different text in **Internal notes**, **Consultation summary** and **Follow-up instructions**. Save the draft. Reload the clinician tab and check all three fields. Keep the patient tab open. It must not show draft text.
2. Choose **Complete consultation** to review the patient preview. Check that the internal notes are absent. Go back to edit, save again, then confirm completion. The chart is now read-only. A summary is required in Web. Follow-up is optional.
3. Choose **Visit history** in either portal or use `?view=history`. Expand a row to read the summary. Only the assigned clinician sees internal notes. Visits appear in completion order. The appointment time may be different in this training exercise. Historical visits without a summary show that it was unavailable.
4. In the patient portal choose **Book again** to filter current openings to the same clinician. The normal booking review and conflict checks still apply.
5. For a conflict exercise open the same active visit in two clinician tabs. Save a change in the second tab and confirm the older preview in the first. The server rejects it. Check for unsaved edits before reloading to read the saved version. Never retry a lost write automatically.

See [ADR 0024](../decisions/0024-visit-summary.md) for the API compatibility boundary. Check both deployments before using this feature in Dev.

## Patient medical record

1. Create a synthetic patient in North clinic. Open **My health** from appointments. Expect an unreviewed allergy status. Sign into the clinician portal separately and start an assigned consultation.
2. Type an unsaved internal note and open **Patient record**. Add a fictional allergy with a reaction. Mark it reported. Save, expand **Full record** and close. The allergy strip updates and the note stays in place. A saved entry is already visible to the patient.
3. Reopen and edit the entry. Confirm it, giving a reason. Check both revisions using the history control. Record a condition and medicine. Stop the medicine in a later revision. Filter **Timeline** by activity, time and clinician.
4. Complete the visit with a public summary. Start a second consultation at this clinic with another clinician. Verify the earlier summary and current entries appear without the original private note. The previous clinician no longer has record access through the completed visit.
5. From **Book → All services and locations**, choose a service at South clinic and confirm the provider and terms. Check that the new record starts empty with sharing off. **My health → Sharing** can direct you to find care. The older Join action applies only to legacy profiles. Never merge by name.
6. Switch back to North and grant access in **My health → Sharing**. During a South consultation, use **Refresh record** to see confirmed active entries in a read-only section. Check that previous visits, stopped medicines and unverified entries stay private. Stop sharing from North and refresh again. The shared section disappears.

Do not place real clinical data in these exercises. An empty list, a failed request and an explicit negative allergy review must remain distinct.

## Patient billing and payments

Use a synthetic patient and the assigned clinician in the same clinic. This lab records simulated full payments only. Never enter payment details.

1. Open **Billing** from the patient appointment screen. A new patient has no invoices. Finish a consultation in the [waiting room](#consultation-waiting-room). Return to **Billing** from the completed room or **Visit history**. Confirm the clinician, Sydney appointment time and amount match the completed visit.
2. Select **Pay now** in two tabs. Dismiss one dialog with Escape. Reload and check the invoice is still due. Confirm in both tabs. Each should show the same paid invoice on refresh. Only one payment audit entry should exist.
3. Reload after a lost response. The page reads the current invoices before offering another attempt. Retry a failed read with **Try again**. A paid or refunded row has no payment action. Empty and unavailable states must remain distinct.
4. Sign in as another synthetic patient. Verify the first patient's invoices are absent. Check the [finance exercise](../labs.md#5-model-a-consultation) for staff-only actions.

### Stripe Sandbox

Use a dedicated test sandbox with synthetic accounts. Local labs, CI and PR Preview default to simulation. [Private Dev](operations.md#private-dev-payments) uses hosted checkout. Keep credentials out of Web, CI, screenshots, logs and shell history.

1. Run `stripe login` and select only the sandbox. Verify test mode with `stripe whoami`. Create a restricted test key with Checkout Sessions write permission in that sandbox. Use the [Stripe CLI](https://docs.stripe.com/cli/listen) with `stripe listen --events checkout.session.completed,checkout.session.expired --forward-to http://127.0.0.1:3100/webhooks/stripe`. Leave the listener running.
2. Run `pnpm run setup`. In the API process environment or ignored root `.env`, set `BILLING_MODE=stripe-sandbox`, `PATIENT_ORIGIN=http://127.0.0.1:5173`, `STRIPE_SECRET_KEY` (restricted test key) and `STRIPE_WEBHOOK_SECRET` (listener signing secret). Start `pnpm lab:patient` and separately `pnpm dev:web`. Use the exact configured origin.
3. Complete a synthetic visit. Open **Billing**, review the amount and select **Pay now** and confirm the amount. Use only [Stripe test cards](https://docs.stripe.com/testing) and a fictional email. Try a decline or cancel. The amount stays due. **Pay now** retrieves the same session and can resume checkout. After a successful test payment, verify **Paid** and one `payment.stripe_sandbox` audit entry. A refresh reads local status. A missing callback requires another **Pay now** confirmation.
4. For a timeout retry the same invoice against the same sandbox. If Stripe reports expiry, review again to start a fresh attempt. Never clear reservations manually. Resolve outstanding sessions before stopping the listener, removing the test settings, expiring temporary keys and restarting the API. See [ADR 0033](../decisions/0033-payment-provider.md).

## Support

Open `/support` on the verified Preview host or use [Support in Dev](web-delivery.md#support-in-dev). Sign in first, verify the active workplace and switch only if authorized. Follow the [desk and manager exercise](private-previews.md#support-acceptance) with separate synthetic identities. Test arrival for an in-person visit less than 30 minutes from its start. Check that a remote visit and an arrival exactly 30 minutes away are rejected.

## Clinical safety net

Use separate North clinic sessions for a synthetic patient, the visit clinician, a second clinician, a manager and reception. In Dev, first run [the five-identity check](dev-portals.md#add-a-second-north-clinician-for-handover) with `pnpm dev:smoke --with-peer`. Start from Inbox → Action centre in each portal. Review [ADR 0073](../decisions/0073-clinical-safety-net.md) for time limits.

1. Complete a synthetic visit. Request an investigation due two Sydney days ago. Check escalation in the clinician and manager queues. Mark the reminder read as manager. Confirm the clinician's reminder and the work remain.
2. Offer that item to the other clinician. Confirm reception cannot route it and the candidate sees no patient or subject. Accept, confirm only this item opens, and verify that the previous clinician cannot update it. Check recent handovers.
3. Record a result. Confirm the patient cannot see the report before review. Share a review. Open it as the patient and mark it read. Confirm receipt is still available. Request a discussion instead.
4. Record a completed discussion as the covering clinician and close with a written outcome. Check access ends and the patient can still see the outcome. Repeat with a referral and ordinary acknowledgement. A clinician-requested discussion must still be recorded after acknowledgement.
5. Withdraw another offer, try stale acceptance, and confirm the item returns to its active owner. Use isolated integration tests for suspension, expiry and unowned work. Check desktop and mobile, including return to the action list and ordinary reception messages.

## Continuity and practice

Use only synthetic data in a single clinic with a completed visit. Open the inbox beside the profile button. Repeat on a narrow screen.

1. Send a clinical question and a separate reception question. Check the clinician sees the first, reception sees only the second and a second patient sees neither. Reply, mark read, resolve, filter to all states and reopen.
2. Assign a dated task. Check the assignee can complete it but cannot open a different item from the visit. Check the overdue filter with yesterday's date.
3. Share a synthetic UTF-8 text file under 16 KB. Inspect the text, download it and share a review. Order a test and record a result. Record a referral handover and reply. Verify drafts stay private and results and replies appear to the patient only after review.
4. During a consultation confirm a synthetic medicine in the patient record. After completion request a renewal from My medicines. Check the clinician decision and confirm that stopping the medicine prevents approval.
5. Open Practice management from a manager profile. Compare Sydney monthly totals to booking and billing. Check a future fee change invalidates an old quote while preserving an agreed fee. Restore the test fee. Reception must not have access.
6. Simulated payments use the existing Billing flow. In persistent Dev use a reviewed synthetic Stripe Sandbox invoice only. Confirm the full amount as manager. A denied or uncertain provider response must remain an exception without marking the invoice refunded. Check test credentials and provider state before retry. No manual invoice edits.

## Returning to a portal

Run `pnpm test:ui navigation.spec.mjs`. The browser checks Patient, Clinician and Support with delayed reads on desktop and mobile. Switch sections, use Back and Forward and reload the destination. Only the reload should request another document or restore the session. During navigation the current tab, header position and address should agree. A cached list can refresh in place. A different signed-in member must never see it.

Add each new primary destination to the first-frame tests. They hold reads open and sample the active control and heading on the first three animation frames after a click or tap. An assertion that retries until the heading appears can miss a flash of the previous section. Check direct Patient entry with an upcoming appointment and retry a failed read with an empty schedule.

Switch to a calendar tab during a booking review or while editing a range, then return. All three portals hide protected details while verifying the session. Drafts live in memory only. The same clinic, role and member must be verified before the schedule is reloaded. A stale move or unavailable slot requires a fresh selection. The range editor checks overlaps again on refresh. Switching weeks discards its draft. Sign-out, a failed session check or a changed actor clears the workspace. Reloading the page starts over.
## Released appointments

Use synthetic accounts at one clinic, two independent patient browser sessions, a clinician and Support. Test at 390 and 1440 px. Do not change the shared clock, suspend shared users or call a live payment provider.

1. Publish a future Video and Phone opening within seven days, at least 15 minutes away. Patient A books Video. Patient B opens Book, selects Video, then **Join waitlist**. Choose matching preferences. Check that no new visit appears yet.
2. Cancel A's visit or move it. Leave B's portal open for the next refresh. Confirm the offer shows a Sydney deadline. Refresh the clinician schedule and verify a hold without a name or withdrawal button. Both modes disappear from open slots. In Support open Today → Waitlist and verify the held time.
3. As B review the fee, doctor and time and confirm once. Check My visits and refresh the other sessions. The clinician sees the new patient. The desk records one accepted offer. Reloading a stale review must never create another visit.
4. Repeat with two waiting patients. Decline or wait until the deadline. The next eligible patient can receive an offer on the next sweep. An expired decision must fail. Confirm reception can remove a request after checking the patient and cannot authorize a refund.
5. As manager open Today → Payment exceptions. A new Preview can have zero open provider cases. Switch report month and check that the exception scope stays global within the clinic. Run the [isolated recovery scenario](../../test/continuity.test.ts) for a missing provider response, revoked grants and one settlement. Preview uses simulated payments.

The [scheduling tests](../../test/waitlist.test.ts) cover contention, stale timers and a worker outage without waiting on wall time. Check that normal booking returns after the deadline plus 90 seconds when the sweep misses its window.
