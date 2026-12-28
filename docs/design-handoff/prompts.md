# Working in CareFlow Studio

Start a single conversation in the private Design artifact. Name the journey and screen IDs. Use the same request for Desktop and Mobile. A manual edit affects only the selected layer, so ask Claude to carry an approved change across both boards.

## Start an iteration

> Work in this CareFlow Studio artifact. For each screen ID I mention, find its Desktop and Mobile pair in the same section. Duplicate both boards together, keep the original pair and label the copies with one iteration name. Apply the requested change to both copies unless I explicitly limit the scope. Reuse components and tokens from the attached CareFlow Design System. Preserve clinical meaning, permissions, clinic scope and synthetic data. Show the result at both widths, describe intentional differences and flag unsupported behavior. Do not update production code, publish or replace the originals.

## Example for booking

> On Patient · Booking, duplicate both widths of P04–P06 as Booking 01. Make the selected practice and time easy to confirm. Keep the clinician, address, Sydney time and fee visible. Show recovery when location access is denied or a slot is taken. At 1440 px use the available space to compare choices. At 390 px keep the action within reach, preserve a 44 px minimum control height and account for the keyboard. Present both widths together.

## Example for a shared control

> Duplicate the P04 Desktop and Mobile pair. Use the CareFlow ChoiceGroup component on both copies to make the selected time clearer. Show the default, selected and unavailable states. Preserve focus indication and provide a cue in addition to colour. Tell me which components or tokens would change. Leave the code-owned library untouched.

## Review before returning to engineering

Check long labels, keyboard and touch, focus return, loading, empty states and recovery. For clinical work, preserve identity, draft status, consent and the distinction between internal notes and a shared summary. Review 320 and 430 px where the proposed reflow could break.

## Return to engineering

> Summarize only the approved variation using the CareFlow handoff template. Include the page, paired screen IDs, iteration name, unchanged behavior, interactions, accessibility, component decisions and acceptance criteria. Export the approved Desktop and Mobile PNGs together and an HTML reference if available. Flag unapproved changes separately. Keep live records, credentials, private links and session data out of public files.
