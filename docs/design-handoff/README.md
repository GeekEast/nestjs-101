# CareFlow Design Handoff Kit

Use one component library and two private Claude Design canvases, **CareFlow Desktop** and **CareFlow Mobile**. Both cover the patient and clinician portals. A screen ID such as P06 describes the same decision on both canvases. These are two widths of the React application. A mobile board does not imply a native app.

| Part | Use it for |
| --- | --- |
| [Design system](../engineering/design-system.md) | Match the shared controls, visual hierarchy and accessibility rules. |
| [Paired references](#prepare-a-baseline) | Compare a proposed layout with the same state at both sizes. |
| [Screen map](screens.md) | Follow a journey and identify the states that must survive a change. |
| [Claude Design prompts](prompts.md) | Initialize a baseline, then iterate on named copies. |
| [Implementation handoff](handoff.md) | Return a small, versioned design decision to Codex. |
| [Working across agents](../engineering/conventions.md#working-across-agents) | Separate design approval, engineering checks and product acceptance. |

## Prepare a baseline

1. Record the full Git SHA. Start the current Web app with `pnpm dev:web`. Use a fresh browser profile with synthetic fixtures. Intercept all API requests before opening a portal, block off-origin requests and fail on missing routes. See the [portal tests](../../apps/web/test) for states. Never export credentials, real records, browser storage, media streams, network archives or live environment configuration.
2. Capture each [screen](screens.md) with the same fixture at **1440 × 1000** and **390 × 844**, CSS pixel ratio 1, Sydney time, en-AU and reduced motion. Wait for the intended content and fonts. Use full pages for scrolling views and the viewport for dialogs. Keep overlays aligned with their trigger. Name each file by ID and state, for example `Desktop/P06-Review.png`. Include the revision, route without secrets, fixture state, dimensions and capture method in a manifest. Preserve the original PNGs.
3. Use the [theme](../../packages/ui/src/theme.css), [public controls](../../packages/ui/src/index.ts) and [stories](../../packages/ui/stories) from that revision. Keep token names and reuse existing components where possible. Mark new variants explicitly. Use a private system derived from the UI package only. Review any later sync separately from edits to a canvas.
4. Import each width into its own private canvas. Keep labels, controls and containers separately editable. Pair identical screen IDs, preserve the reference copy and compare every board with its PNG, especially dense schedules, dialogs and the narrow workspace. Design layers freeze a visual state. Authentication, focus trapping, scrolling and network responses still need real browser tests.
5. Store exports and private links outside tracked files. Use `.local/handoff/` for working copies. Share only the approved selection with engineering. On a later refresh compare the prior SHA with the new source, recapture changed states at both widths and keep the designer's working boards intact.

## Iterate safely

Start with one pair, such as **P04 → P06**, or **C05 → C09**. Duplicate the relevant boards, retain the baseline and note what changed. Check long names, empty lists, errors and keyboard access. The patient and clinician have different permissions even when their components look similar. Use the [return template](handoff.md) when the design decision is ready.

Design references use fixtures. For implementation evidence follow [product acceptance](../engineering/conventions.md#product-feature-acceptance) and the [private Preview demo procedure](../runbooks/pr-demos.md).
