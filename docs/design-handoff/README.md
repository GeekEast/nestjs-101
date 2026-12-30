# CareFlow Design Handoff Kit

Open **CareFlow Studio**, a single private Claude Design artifact. Choose a journey in Pages. Each section pairs Desktop on the left with Mobile on the right. Both boards carry the same ID. Use one conversation to change both widths of the React application. The attached native **CareFlow Design System** supplies components and tokens.

For example, find P04 on Patient · Booking. Ask Claude to duplicate the pair, make the selected time easier to see at both widths and keep the fee and clinician visible. Review both copies before approving them. Pairing is a working convention. Dragging a layer or changing text on one board only edits that board.

| Part | Use it for |
| --- | --- |
| [Design system](../engineering/design-system.md) | Match the shared controls, visual hierarchy and accessibility rules. |
| [Paired references](#prepare-a-baseline) | Compare a proposed layout with the same state at both sizes. |
| [Screen map](screens.md) | Compare the original pairs with [new and changed journeys](screens.md#changes-since-the-baseline) before editing. |
| [Claude Design prompts](prompts.md) | Initialize a baseline, then iterate on named copies. |
| [Implementation handoff](handoff.md) | Return a small, versioned design decision to Codex. |
| [Working across agents](../engineering/conventions.md#working-across-agents) | Separate design approval, engineering checks and product acceptance. |

## Prepare a baseline

1. Record the full Git SHA. Start the current Web app with `pnpm dev:web`. Use a fresh browser profile with synthetic fixtures. Intercept all API requests before opening a portal, block off-origin requests and fail on missing routes. See the [portal tests](../../apps/web/test) for states. Never export credentials, real records, browser storage, media streams, network archives or live environment configuration.
2. Capture each [screen](screens.md) with the same fixture at **1440 × 1000** and **390 × 844**, CSS pixel ratio 1, Sydney time, en-AU and reduced motion. Wait for the intended content and fonts. Use full pages for scrolling views and the viewport for dialogs. Keep overlays aligned with their trigger. Name each file by ID and state, for example `Desktop/P06-Review.png`. Include the revision, route without secrets, fixture state, dimensions and capture method in a manifest. Preserve the original PNGs.
3. Use the [theme](../../packages/ui/src/theme.css), [public controls](../../packages/ui/src/index.ts) and [stories](../../packages/ui/stories) from that revision. Keep token names and reuse existing components where possible. Mark new variants explicitly. Use a private system derived from the UI package only. Review any later sync separately from edits to a canvas.
4. Import both widths into one private Design artifact. Give each file a unique name and place both boards for an ID in the same section on the same page. Keep labels, controls and containers separately editable. Compare every board with its PNG, especially dense schedules, dialogs and the narrow workspace. Design layers freeze a visual state. Authentication, focus trapping, scrolling and network responses still need real browser tests.
5. Store exports and private links outside tracked files. Use `.local/handoff/` for working copies. Share only the approved selection with engineering. On a later refresh compare the prior SHA with the new source, recapture changed states at both widths and keep the designer's working boards intact.

## Use the native design system

Use [Claude Code design sync](https://code.claude.com/docs/en/artifacts#sync-a-design-system-from-your-repository) to publish the reviewed UI package to one private Design System artifact. Keep the sync target in the private handoff workspace so future syncs update the same library without committing its link to the public repository. Attach that library to Studio. Keep the component catalogue in the native system and product journeys in Studio.

In Studio, name the component, state and screen pair in the request. For example, try a new `ChoiceGroup` arrangement on copies of both P04 boards. Start with layout, then review keyboard interaction and unavailable choices. See [Claude Design guidance](https://support.claude.com/en/articles/14604416-get-started-with-claude-design).

The synced library is read-only. For an approved shared change, update the component and stories in `packages/ui`, verify the change and run `/design-sync` against the same target. Refresh the installed version in Studio and compare affected pairs against the new Web revision. Captured layers do not automatically inherit library updates. Check the source version and board hashes before importing. Preserve any designer edits and reconcile differences on a new copy.

## Iterate safely

Start with one pair, such as **P04 → P06**, or **C05 → C09**. Duplicate the relevant boards, retain the baseline and note what changed. Check long names, empty lists, errors and keyboard access. The patient and clinician have different permissions even when their components look similar. Use the [return template](handoff.md) when the design decision is ready.

Design references use fixtures. For implementation evidence follow [product acceptance](../engineering/conventions.md#product-feature-acceptance) and the [private Preview demo procedure](../runbooks/pr-demos.md).
