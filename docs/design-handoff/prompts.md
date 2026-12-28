# Working in Claude Design

Use these prompts with the matching private project. The original boards are the reference. Request a copy before experimenting. Attach only the relevant PNGs, screen IDs and component guidance if they are missing. Keep the source revision with each iteration.

## Desktop

> Work in CareFlow Desktop at 1440 CSS pixels. Start by locating the existing patient boards P01–P11 and clinician boards C01–C12. Keep the imported baseline intact. Use the matching CareFlow library and preserve the warm patient palette, calm typography and compact clinician schedule. For the listed screen IDs, duplicate the selected boards and name the copies with the iteration number. Keep the original clinical meaning, clinic scope, permissions and labels intact. Show the primary decision, keyboard focus order, recovery path and the effect of long names. Keep identity, draft status, consent and patient visibility explicit. Explain any component or behavior change. Do not connect a backend, publish, change code or overwrite a baseline.

## Mobile

> Work in CareFlow Mobile at 390 CSS pixels. Use the same screen IDs, synthetic data and clinical decisions as Desktop. Duplicate the selected boards first. Design for one-handed use, 44 px minimum controls, long labels, the on-screen keyboard and a visible primary action. Preserve content order and access to all actions. Show where a wide panel becomes a sheet, tab or separate step, how it closes and where focus returns. Make the distinction between a private clinical note and a patient summary unambiguous. Check 320 and 430 px as additional cases. Flag any desktop change needed for parity. Keep the baseline intact and do not publish or change code.

## Example iteration

> Duplicate P04, P05 and P06 into a group called Booking 01. Help a patient choose an in-person appointment without losing the selected clinician or time. Compare one compact option with one guided option. Preserve clinician, practice address, time zone and fee on review. Include a location-denied case and a slot-taken case. Do not add new backend capabilities. Return the selected IDs, open decisions and interaction differences for the other width.

## Return to engineering

> Summarize only the approved variation using the CareFlow handoff template. Include both widths, unchanged behavior, state transitions, accessible names, keyboard and touch behavior, token or component changes, failure recovery and testable acceptance criteria. Export the matching PNGs and an HTML reference if available. Flag unapproved changes separately. Do not copy live records or include credentials, access links or session data.
