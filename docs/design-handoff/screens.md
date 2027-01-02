# Screen map and state boundaries

The original Studio baseline pairs Desktop and Mobile for each ID. Preserve these IDs when duplicating boards. Use the [coverage changes](#changes-since-the-baseline), [business rules](../domain/business-rules.md) and [portal tests](../../apps/web/test) to confirm current behavior. A baseline label can predate the current navigation.

| Page | Paired screen IDs |
| --- | --- |
| Patient · Booking | P04, P05, P06 |
| Patient · Home and access | P01, P02, P03 |
| Patient · Waiting and consent | P07, P11 |
| Patient · History, health and billing | P08, P09, P10 |
| Clinician · Scheduling | C01, C02, C03 |
| Clinician · Consultation | C04, C05, C12 |
| Clinician · Patient record | C06, C07 |
| Clinician · AI notes | C08, C09 |
| Clinician · Templates | C10, C11 |

## Patient

| ID | View | State shown | Preserve or test |
| --- | --- | --- | --- |
| P01 | /patient | Signed out | Clinic and patient identity, invalid sign-in, session expiry |
| P02 | Registration | Empty form | Field errors, existing account, back to sign-in |
| P03 | Home | Next visit booked | Check-in, reschedule without losing the original slot, cancellation confirmation |
| P04 | Appointments | Video time selected | Service, clinician, fee, Sydney time, no openings and stale times |
| P05 | Practice search | In-person choices | Manual search, denied location access, no matches |
| P06 | Review | In-person booking | Show location, time and fee before confirming, recover a lost slot |
| P07 | Waiting room | Checked in | Leave, called and disconnected states |
| P08 | Visit history | Completed visit expanded | Shared summary, follow-up and book again, no private notes |
| P09 | My health | Clinic record | Source, verification, sharing controls, unknown allergies |
| P10 | Billing | Outstanding invoice | One payment action, pending, return, paid and failure |
| P11 | Consent | AI assistance requested | Explain destination and purpose, refuse or withdraw without losing care |

Booking follows P01 or P02 → P04 → P05 for an in-person visit → P06 → P03. Video skips practice search. P03 → P07 → P11 covers arrival and optional consent. History, health and billing remain separate destinations.

## Clinician

| ID | View | State shown | Preserve or test |
| --- | --- | --- | --- |
| C01 | /clinician | Staff sign-in | Independent session and clinic context |
| C02 | My schedule | Published and booked times | Week navigation, occupied slots and withdrawal restrictions |
| C03 | Availability | Editor open | Modality, required fields, conflicts and validation |
| C04 | Waiting room | Patient in queue | Call, stale arrival and empty queue |
| C05 | Clinical workspace | Active consultation | Patient identity, private note, shared summary and draft recovery |
| C06 | Patient record | Overview open | Active allergies, unknown vs reviewed, return to the same visit |
| C07 | Full record | Detail view | History, provenance, edits and stale revisions |
| C08 | Scribe | Synthetic transcript | Speaker review, evidence, withdrawal and interruptions |
| C09 | Draft review | Unsaved SOAP draft | Check sources, edit, discard and explicitly apply before saving |
| C10 | Note templates | System library | Default, personal copies and empty library |
| C11 | Template editor | Unsaved customization | Free text, structure, preview, validation and cancel |
| C12 | Video | Camera not connected | Join, retry, disconnected media and chart focus |

Publish availability via C01 → C02 → C03. A consultation starts at C04 → C05. C06 and C07 must preserve the open visit. C12 is a video variation. C08 → C09 requires consent. C10 → C11 changes a personal format without mutating the system SOAP template.

## Changes since the baseline

These states need a fresh Desktop and Mobile comparison. The map does not assign new Studio IDs until the pair has been reviewed. Use synthetic data and keep the original boards.

| Journey | Baseline reference | Desktop | Mobile | Current behavior |
|---|---|---|---|---|
| Sign-in and first clinic | P01–P04, changed | Sign in before selecting a service | Review provider and fee before choosing a slot | [First membership](../runbooks/product-acceptance.md#patient-identity) |
| Navigation and account | P03, C01, changed | Avatar opens details, keep the new destination active during loading | Check bottom navigation, account sheet and return from another tab | [All portals](../runbooks/product-acceptance.md#returning-to-a-portal) |
| Notifications | Unmapped | Bell, unread list, reminder settings | Open an update and return to the booking | [Notification journey](../runbooks/notifications.md) |
| Released time | P04, C01, changed | Patient review with fee and deadline, clinician week and desk waitlist | Keep the deadline above confirmation, separate held and open counts and place all-month exceptions first | [Paired journey](../runbooks/product-acceptance.md#released-appointments) |
| Support | Unmapped | Day book, arrival and billing review | Check long rows, filters and action visibility at phone width | [Desk and manager scope](../runbooks/private-previews.md#support-acceptance) |

For P2.3, compare **Inbox → Visit files** at 390 and 1440 px for the patient and treating clinician. Check the compact upload form, review before release, withdrawal confirmation and expired state. Verify that Support has no file entry. [Local exercise](../runbooks/clinical-files.md) · [Browser checks](../../apps/web/test/visit-files.spec.mjs). Shared review remains pending.

## Responsive review

- Keep the same primary action and safety information across widths. Reflow scheduling choices without silently selecting another time.
- Compare the desktop split view with the narrow reading order. Keep patient identity and the distinction between private and shared content visible before saving.
- Keep controls at least 44 px high on phones. Verify long text, focus return, keyboard navigation, contrast and reduced motion in the implemented UI.
- Never infer a new permission, API transition or clinical fact from a fixture. Follow the [ownership map](../domain/bounded-contexts.md) and [terminology](../domain/glossary.md).
