# CareFlow design system

For visual iterations, follow the [Design Handoff Kit](../design-handoff/README.md). CareFlow Studio pairs Desktop and Mobile layouts and uses the native CareFlow Design System synced from the UI package. Update shared components and tokens in the package, then refresh the same library after approval.

The [decision](../decisions/0021-design-system.md) combines warm patient branding with a compact schedule. The patient portal, directory and booking preview share the [public entry](../../packages/ui/src/index.ts). The portal and directory ship together. The [patient appointment screen](../runbooks/product-acceptance.md#patient-booking) uses live clinic availability. The separate design preview uses in-memory fixtures and stays local.

## Try it locally

Review [note templates](http://127.0.0.1:6006/?path=/story/careflow-system--note-templates) at phone and desktop widths. Test text selection, field instructions, keyboard controls and both Structure and Example note views and check the Default badge in both groups. Confirm that Customize opens an unsaved copy. The visit picker groups personal and system formats and keeps one choice through consent and transcription.

1. Run `pnpm install --frozen-lockfile` at the repository root.
2. Run `pnpm storybook` and open [Foundations](http://127.0.0.1:6006/?path=/story/careflow-system--foundations). Try button variants and field errors in Controls. Inspect keyboard focus and run the Accessibility panel.
3. In another terminal run `pnpm dev:web`. Open [the appointment preview](http://127.0.0.1:5173/design.html) on the printed port. Book a synthetic visit, try the same time with a different doctor, then cancel and check the slot returns. Reload to clear all visits. The [directory](../runbooks/web-delivery.md) needs a running API for live results.

## Choose the smallest component

| Need | Use | Keep in Web |
|---|---|---|
| Brand and hierarchy | Brand, cf-title, cf-heading, Card | Illustration, page structure, copy |
| Actions | Button, Toggle, Dialog | Whether a change is safe and when to confirm |
| Input | TextField, SelectField, ChoiceGroup and Choice | Validation and practitioner profiles |
| Feedback | Alert, Skeleton, Badge | Recovery actions, status labels and domain meaning |

Use the [theme](../../packages/ui/src/theme.css) for colour, spacing, type, focus and radii. Keep raw palette values there except illustration artwork. Cream is the canvas, plum carries text and actions, coral highlights orientation. Use the display face for headings, sans serif and tabular figures for dense controls. Preserve the 44 px control minimum on phones. Use visible text alongside state colour. Every icon-only action needs an accessible name. Native links navigate. Buttons perform actions.

Keep clinic, scheduling, API and persistence concerns out of UI. Prefer existing controls. Add a shared abstraction after a second use or when a complex interaction needs a single accessible implementation. Export through the package root and add examples for normal, unavailable, error and recovery states where applicable.

## Signed-in workspaces

Use the [record story](http://127.0.0.1:6006/?path=/story/careflow-system--medical-record) to compare allergy states. Show unknown, reviewed negative and reported reactions in words. A record panel uses the shared dialog focus trap and can expand without remounting the consultation. Keep the patient page read-only except for membership and sharing. Require explicit confirmation for each of those actions.

Patient, Clinician and Support share the workspace header, warm paper surface, plum actions and display headings. Use a clear rule between tasks and compact controls. Keep the clinic visible and role-specific actions beside the avatar. At every width, the 44 px account button shows initials only, with no chevron or identifying tooltip. Open it to check the name, username, clinic and role or to sign out. Use the existing portrait mapping only for reserved synthetic practitioners.

Keep destinations in the same order on desktop and mobile for each portal. Centre the icons and labels within the mobile bar above the safe area. Leave at least 8 px between the top rule and the icons. Use top navigation on wide screens and bottom navigation on phones. The [booking review](http://127.0.0.1:6006/?path=/story/careflow-system--patient-booking) sits beside the Sydney calendar or above mobile navigation. Reserve space for both controls and keep focused openings visible. Clear a tentative time when switching dates, clinicians or visit types. Preserve the original appointment throughout rescheduling.

Keep the patient shell through check-in and completion. Waiting room and Visit history belong to My visits. Use the shared patient heading, a consistent baseline when subtitles wrap, and pill-shaped primary actions. Link back to the current clinic's explicit `view=visits` even with no scheduled visits. The default portal chooses booking on an empty schedule. Keep clinical controls compact and hide the panel size switch when the record already fills the viewport.

The sign-in form width cap applies only before sign-in. Check 800, 801, 820 and 821 CSS pixels around the workspace and sign-in breakpoints. Measure the calendar, visit list, notification feed and toolbar as well as document overflow. Words can wrap one letter at a time without overflowing the page. Compare the [phone](../../apps/web/test/visual/patient-harbour-390.png) and [tablet](../../apps/web/test/visual/patient-harbour-820.png) heading artwork separately from system fonts.

Show the bell only when the session enables notifications. Only describe reminder timing after reading preferences. Present [notification delivery](http://127.0.0.1:6006/?path=/story/careflow-system--notifications) separately from read status. A captured demo email does not imply delivery to the patient.

- The [next appointment](http://127.0.0.1:6006/?path=/story/careflow-system--upcoming-visit) leads with Sydney time, clinician details and the two management actions. Separate new bookings from rescheduling. A clinician row may show an opening from the first page. A missing time in a paged response does not establish that the clinician has no availability.
- The desktop calendar compares seven days against a shared half-hour axis. The default 9 am to 5 pm window expands to include every returned time. Blank cells have no action. During a Sydney autumn clock change both repeated times have their own labelled rows. On smaller screens keep the date and zone with the time and let the clinician focus on one day.

Keep the brand and account control aligned when moving between wide and narrow pages. Keep the active destination visible during slow reads. Show a neutral [opening state](http://127.0.0.1:6006/?path=/story/careflow-system--portal-opening) until authentication resolves. Session rechecks preserve the navigation frame and reserve the avatar space while concealing protected content. See [ADR 0056](../decisions/0056-portal-navigation.md).

Use the [section skeleton](http://127.0.0.1:6006/?path=/story/careflow-system--portal-section-loading) below the new heading or [rows](http://127.0.0.1:6006/?path=/story/careflow-system--inbox-loading) for a list. Both reserve space and announce the read immediately. The bars appear after 150 ms. Keep the footer at the bottom of the viewport or below the content. Reserve the single line for inline feedback. Leave counts and empty results unset until confirmed. On direct Patient entry without a destination, wait for the schedule before showing a selected tab or title.

On a refresh of the same schedule or invoice page, keep the verified rows in place and disable actions that depend on the new result. Discard stale results when authority changes or a write needs reconciliation. The [frame checks](../../apps/web/test/navigation.spec.mjs) hold reads open to catch temporary collapse on desktop and mobile.

## Verification

Check the [transcript review states](http://127.0.0.1:6006/?path=/story/careflow-system--transcript-review). Keep the captured words and clinician correction distinguishable on narrow screens. Exclusion must be reversible and keyboard accessible. Treat a dose mismatch as a request for review. A matching number does not establish clinical correctness.

Review [patient billing](http://127.0.0.1:6006/?path=/story/careflow-system--patient-billing) at phone width. Show visit time, clinician and full amount before confirmation. Label simulation clearly and keep card fields outside CareFlow. In the [Stripe Sandbox story](http://127.0.0.1:6006/?path=/story/careflow-system--stripe-sandbox), distinguish starting checkout from checking an existing attempt. Use one **Pay now** action. Ask for confirmation with the exact AUD amount. Never ask patients to choose a test provider. Distinguish a failed read from an empty list. Test dismissing the dialog with Escape and verify the paid and refunded states have no payment action.

Practice search uses a picker dialog. Keep its search field anchored while suggestions change. Choosing a result updates the calendar and closes the dialog. Escape keeps the current practice. A failed location lookup must leave manual search available.

Check the [hybrid booking story](http://127.0.0.1:6006/?path=/story/careflow-system--hybrid-booking). Verify that changing mode clears the chosen time. Confirm keyboard navigation, location and AUD fee at phone width.

For [patient rescheduling](../runbooks/product-acceptance.md#reschedule-a-visit), check the [review and recovery states](http://127.0.0.1:6006/?path=/story/careflow-system--reschedule-states). Keep the current and proposed times explicitly labelled. Dismissing the dialog must not release a slot.

The [clinician workspace](../runbooks/product-acceptance.md#clinician-availability) uses the shared session shell and form controls. The week becomes a daily list on narrow screens. Tap a day to focus the list and tap it again to return to the week. The [schedule overview](http://127.0.0.1:6006/?path=/story/careflow-system--schedule-overview) prioritizes today and the next patient in the selected week. Keep the seven Sydney dates and time grid visible when changing weeks, including across a month boundary and on an empty week. On phones keep the seven-day selector in view. Clear old slots, patient names and counts immediately. Only report an empty week after the read succeeds. Empty dates can be expanded. Available times expose a withdrawal dialog, booked times show the assigned patient's display name and past openings have no action. Check the [availability states](http://127.0.0.1:6006/?path=/story/careflow-system--availability-states) and test a full week with the live API.

Review [prescription states](http://127.0.0.1:6006/?path=/story/careflow-system--prescription-review) at phone width. Name the visit participant in the confirmation. Pair each final decision with a simulation notice. Keep the request separate from the clinician's working text so a refresh cannot replace unsaved notes.

Review [visit preparation](http://127.0.0.1:6006/?path=/story/careflow-system--visit-preparation) on a narrow screen. Keep check-in optionality visible, distinguish private drafts from shared answers and show the reason before the clinician expands the details.

For follow-ups keep the patient summary separate from the structured request. Use the existing portal header and navigation. On a phone, open the selected recall as a detail view with a return action. Show the suggested dates, price and location before confirmation. See [reception](http://127.0.0.1:6006/?path=/story/careflow-support--recall) and [outside dates](http://127.0.0.1:6006/?path=/story/careflow-support--outside-dates).

Review [visit history](http://127.0.0.1:6006/?path=/story/careflow-system--visit-history) alongside the [two-portal exercise](../runbooks/product-acceptance.md#visit-history-and-consultation-summary). Keep the patient preview and published text on the same renderer. Separate internal notes from shared text. Test long paragraphs, older records, empty pages, keyboard expansion and a stale draft.

Review [video states](http://127.0.0.1:6006/?path=/story/careflow-system--video-consultation) with a keyboard. Keep the device check separate from joining. Distinguish leaving from ending for everyone. Recheck actual media at both widths in the [video lab](../runbooks/video.md).

Compare the [clinical workspace controls](http://127.0.0.1:6006/?path=/story/careflow-system--clinical-workspace) and rehearse the [active visit](../runbooks/product-acceptance.md#clinical-workspace) in Web. Keep one media session and one editor per arrival. Layout changes must not request devices, reconnect a participant or reset a template, uncommitted review or patient text. Show an explicit audience for internal notes and patient-facing fields. Check long transcripts with a keyboard and test withdrawal with the review panel hidden.

Use the [waiting room states](http://127.0.0.1:6006/?path=/story/careflow-system--waiting-room) to review check-in, call and closure. Announce phase changes without moving focus. Keep the participant, appointment time and check-in time together. Disable writes during a failed refresh and keep unsaved notes only for the same verified actor and arrival.

Check [booking recovery](http://127.0.0.1:6006/?path=/story/careflow-system--booking-recovery) and [session rechecks](../runbooks/product-acceptance.md#returning-to-a-portal). Keep the selected time and review action in view together. Test Tab, Escape, the last slot and a narrow viewport. Use visible button text as the accessible name and append date context for assistive technology. Include WCAG 2.1 A rules in both scheduling suites.

Run `pnpm exec playwright install --only-shell chromium` once. Run `pnpm storybook:build` followed by `pnpm test:ui`. Tests serve the static gallery and Web on isolated loopback ports. axe checks selected WCAG A and AA rules. Keyboard tests cover radio navigation, dialog dismissal and focus return. Manually review zoom, screen readers, contrast and touch layouts before claiming conformance.

Visual baselines cover the [palette](../../apps/web/test/visual/palette.png), [next available clinician portrait](../../apps/web/test/visual/next-clinician.png) and [illustration](../../apps/web/test/visual/landscape.png). Full-page screenshots are review evidence because system fonts vary across platforms. Inspect differences before using `pnpm test:ui --update-snapshots`. Commit intended baseline changes with the rationale. The verify workflow retains the static gallery and browser captures in the design-review artifact for seven days when UI inputs change. Serve the gallery over local HTTP. Keep it out of the release image.
