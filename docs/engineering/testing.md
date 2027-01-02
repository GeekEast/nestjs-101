# Testing strategy

See the [team demo](../labs/verification.md) for a side-by-side example of a real failure, shrinking, model checking and proof.

## Choosing verification

Start a change by naming the failure a user could observe and the rule that prevents it. Choose the smallest check that can expose that failure. Add another method when it answers a different question. The [verification map](#verification-map) records existing evidence.

| What could go wrong? | Start with | When to go further |
|---|---|---|
| A local decision, DTO or state transition is wrong | Unit tests for accepted, boundary and rejected inputs | Use property-based tests when there are many meaningful combinations |
| A database, broker or framework behaves differently from our assumptions | Integration test against the real dependency, checking persisted effects | Inject a failure at the commit, publish or ACK boundary when recovery matters |
| Correct components fail to work together for a user | E2E test for the critical workflow and its observable outcome | Keep input permutations in cheaper tests |
| An invariant may fail for an unusual input or history | Property-based testing with an independent expectation, generated inputs and shrinking | Preserve a minimal failing example as a regression. Record seed and path to replay a failure |
| The result depends on interleaving, retries, crashes or timeouts | TLA+ with TLC for protocol design, plus a race or fault test against the implementation | Check safety and, when progress matters, state the assumptions needed for recovery |
| A high-impact rule must hold for arbitrary values or histories | Lean 4 for a stable mathematical statement, plus tests of the corresponding TypeScript rule | Prove that valid effects occur as well as ruling out invalid ones when an empty result could pass |

### When to change a model or proof

- **TLA+** — Revisit a model when a change affects who can act, action ordering, atomicity, retries or failure recovery. Describe the state bounds and any fairness assumptions. Exercise a broken variant that fails the intended property. A change to a timeout value alone usually needs a clock-controlled unit test.
- **Lean 4** — Revisit a theorem when the domain, transition function, preconditions or guarantee changes. State the business interpretation of each assumption. Check the proof without placeholders and exercise the same boundary in application tests. Use ordinary tests for request wiring and storage behavior.
- **Both** — Split the questions. For EVT-003, TLC asks whether committed work can disappear between publish, write and ACK. Lean proves uniqueness and membership for IDs that reach the inbox. A real worker crash test checks the connection between them.

For example, adding partial refunds invalidates the full-refund assumption in the [billing proof](../../formal/lean/CareFlow.lean). Revisit the amount invariant, generate payment histories and race two refunds against PostgreSQL. Consider TLA+ if refunds become a multi-step protocol with independently retried operations. Changing an invoice label alone leaves the proof unaffected.

In review, link the rule, failure case and evidence. If the implementation changed near a model, explain which assumption changed or why the existing abstraction still applies. Update the verification map when its evidence changes. A routine refactor that preserves behavior and assumptions needs no new formal artifact.

## Running the checks

For medical records, run `pnpm test:db` against disposable schemas. [Record tests](../../test/record.test.ts) exercise two clinics, active assignment, concurrent revisions, revocation and audit failure. The timeline projects published visit fields directly. The chart policy, notification replay protocol and outbox invariants are unchanged. Run `pnpm test:ui` for record focus, corrections and sharing controls.

| Risk | Smallest useful check | Command |
|---|---|---|
| Domain transitions, credential configuration, DTO validation | Node tests with literal fixtures and controlled clocks | `pnpm test` |
| Clinical drafts omit facts, add unsupported details or cite unrelated speech | [Synthetic note controls and optional Promptfoo comparison](clinical-note-evals.md) | `pnpm test` |
| Assignment, constraints, rollback and concurrent writes | Two Nest application instances and a real PostgreSQL database | `pnpm test:db` |
| Concurrent bookings and withdrawal | [TLA+ scheduling model](../../formal/scheduling/README.md) with each uniqueness constraint and publication check disabled in turn | `pnpm model:check` |
| Crash windows and duplicate delivery | [TLA+ delivery model](../../formal/delivery/README.md) with safety, recovery and counterexample checks | `pnpm model:check delivery` |
| Different retry histories on a real database | Seeded fast-check plans with a queue model and PostgreSQL | `pnpm test:property` |
| Inbox membership, replay, amounts and access | Lean proofs, offline after the first Docker build | `pnpm proof:check` |
| Queue visibility, redrive, projection lag, PDF generation or lost acknowledgements | Disposable PostgreSQL and AWS Emulator with the AWS SDK | `pnpm test:system` |
| Documentation drift and package boundaries | Generator fixtures, static import checks and lint | `pnpm check` |
| Bazel output differs from pnpm, or a Node.js pin drifts | Build both, then compare bytes. A pin test runs in `pnpm check` | [Bazel guide](bazel.md) and `node scripts/bazel/compare.mjs` |
| All of the above | Start Compose and run the application suite | `pnpm infra` then `pnpm verify` |
| GitOps, trace continuity, recovery and load | Argo CD, OTLP queries, fault injection, restore and one-slot race | [Combined rehearsal](../rehearsal.md) with `pnpm cloud:rehearse` |
| Selective preview publication | Build selection, partial pushes and digest checks | [Local registry rehearsal](../runbooks/private-previews.md#rehearse-locally) with `pnpm cloud:preview-publish` |
| Preview release consumption | ApplicationSet, Pod identity and a patient session | [Local record rehearsal](../runbooks/private-previews.md#rehearse-locally) with `pnpm cloud:preview-records` |
| Misidentified sandbox, incomplete reads, trust drift or cost regression | Synthetic AWS and GitHub responses and deterministic price scenarios | [Preflight tests](../../scripts/platform/preflight.test.mjs) in `pnpm check`. See the [operator checks](../runbooks/sandbox.md#read-only-project-checks) for live evidence. |
| Image, role grants, migrations, replica rollout and queue wiring | Disposable kind cluster, Helm, PostgreSQL and AWS Emulator | `pnpm cloud:check` and [mock Terraform plans](../cloud.md) |
| Environment drift | Compare both mock plans against shared controls and expected scale, including negative input cases | [Offline commands](../runbooks/sandbox.md#before-opening-an-account) and [parity limits](../decisions/0010-environment-parity.md) |

### Build timings

[Build timings](../../.github/workflows/build-timings.yml) runs daily and on manual dispatch from main. Run `node scripts/ci/timings.mjs` locally with read-only GitHub CLI access. It reads run and job metadata, never private cluster data. Inspect the run summary for samples and durations in seconds.

Start with the latest 60 runs of each workflow. Inspect up to 30 matching groups and report up to 20 successful distinct revisions per series, separated by build policy. Skip retries. Match PR runs by branch, SHA and start times within ten seconds. Count queue time once and finish when the last required job completes. Require both platforms and an actual rehearsal. A publisher must build an image and run the merge step. The push clock ends at that step, before notification and cluster rollout. Use the [Dev release checks](../runbooks/dev-delivery.md) for running digests and health.

Use nearest-rank P50. Withhold P95 until the group has 20 samples. Small samples and shared runners can obscure regressions. Compare the restore, dependency, test and assembly steps before attributing a change to a cache.

### Bazel performance history

Open a [Bazel builds run](https://github.com/GeekEast/nestjs-101/actions/workflows/bazel.yml) and read the **performance** summary. Expand either platform to inspect earlier jobs by revision. Download `build-performance` for the JSON snapshot, retained for 30 days. This advisory runs after a successful selected matrix and gate on first attempts for same-repository PRs and main pushes. The existing daily report still measures the full PR and release clocks. Neither report needs cluster access.

To replay a successful build locally, run `node scripts/ci/build-performance.mjs <run-id>` with read-only GitHub CLI access. An optional second argument saves the JSON to a local file. The [collector](../../scripts/ci/build-performance.mjs) reads the current run and at most 30 earlier distinct heads from the latest 60 runs for that event. It excludes later completions, forks, failed workflows and retries. A replay uses the window available today. Use the saved snapshot for the original window. Only IDs, revisions, timestamps, known labels, durations and derived measures enter the snapshot. Do not attach raw profiles or job logs.

Compare job time and phase time separately. Job time excludes queueing and includes setup. Linux measures both archive restores, build and test, image checks and offline execution. Windows measures download restore, fetch and build and test. The Node setup step records archive outcomes. A restored Linux action archive can match an exact key or a fallback prefix. Windows intentionally has no action archive. Archive matches cannot tell us how many compiler actions ran. Use the [local lab](../labs/bazel.md#compare-disk-cache-restores) to investigate that question.

**How to read a signal**

- Match platform, event, output policy and both archive outcomes. Unlabelled builds remain visible outside the reference group. Missing, skipped or inconsistent measurements leave a gap.
- Reserve the current and two preceding comparable builds. Use the next 8 to 20 as the reference. Until there are 11 comparable builds the signal is `learning`. The table shows nearest-rank P50 and, at 20 reference samples, P95.
- The advisory line is P50 plus the largest of 10 seconds, 25% of P50 and three median absolute deviations. One slow build shows `watch`. A current build at or above the line plus either of its two predecessors at or above the same line produces a `regression` annotation. The next build below the line clears it. These are starting thresholds for investigation.
- Follow the linked jobs to compare the affected phase and runner changes. Check dependency and toolchain diffs before changing cache keys. If a stage changes meaning, update its label and [fixtures](../../scripts/platform/build-performance.test.mjs) together and start a fresh comparison group. Missing evidence warrants fixing the collector. A timing warning never blocks a release.

### Inbox performance

Use the [local inbox lab](../labs/inbox-performance.md) when changing board SQL, pagination or browser rendering. Compare like-for-like page sizes, exact counts, query plans and both viewports on a quiet machine. Run the [CNT-001 suite](../../test/continuity.test.ts) separately for access and cursor correctness. The [measurement tests](../../scripts/platform/inbox-performance.test.mjs) run during `pnpm check`. The [Inbox performance workflow](../../.github/workflows/inbox-performance.yml) runs in isolation on relevant PRs, main pushes and manual dispatch. Inspect its job summary and 30-day JSON artifact. [Reproduce warnings and the recovery drill](../labs/inbox-performance.md#optimization-and-recovery) before changing the advisory budgets. Missing evidence or incorrect pages fail the lab. Timing warnings do not vote in the release gates.

### Checks selected in CI

Require `verify`, `offline` and `bazel-gate`. The `offline` gate requires both parallel jobs, `terraform` and `cluster`, and checks the selected rehearsal result. The cluster job scans the same local images it loaded into kind. The `bazel-gate` check aggregates planning, the PR graph audit and selected Linux and Windows jobs. Single-record promotions have their own validated checks. Four expensive checks run only when the changed files can affect them: the browser tests, the kind rehearsal with its image checks, the Terraform mock plans and the Bazel jobs. Everything else runs on every PR. [ADR 0026](../decisions/0026-selective-checks.md) records why.

- Read **Selected checks** in the job summary of `verify`, `cluster`, `terraform` or `select`. It names each decision and the files behind it.
- The rules live in [`scripts/ci/plan.mjs`](../../scripts/ci/plan.mjs). A file without a rule runs every check. Add a rule only when a check that always runs covers the file, or when you can name the checks it needs. Add the case to [the tests](../../scripts/platform/selection.test.mjs).
- The `impact` job compares the rules with the Bazel graph. When the audit names a missing dependency, widen the named rule. If Git cannot resolve the event base, check the checkout first. A Dev promotion can move main between the event and the merge build. Bazel's `select` and `impact` fetch full history so both compare the merge tree to the recorded base SHA even then.
- The `impact` job also lists **Image inputs**: one fingerprint for each image, compared with the base and the previous head. It reads only and selects nothing. [ADR 0027](../decisions/0027-image-input-fingerprints.md) explains the fingerprint and [ADR 0030](../decisions/0030-preview-record-rehearsal.md) covers its use by the separate preview publisher.
- A skipped check is not evidence. Run it locally when in doubt, or add the `preview` label. The label runs all four checks and starts the workflows again without a commit.
- Before a rule skips a check, read the whole step. List every file the check reads, also outside its own workspace, and everything else the step does. The secret scan used to sit inside the image checks. It now runs for every change.
- To run every check on every PR, run `gh variable set CAREFLOW_FULL_CI --body true`. Delete the variable to select again. A push to main always runs every check.

Tag tests for registered invariants with literal titles such as `test('[SCH-001 SCH-003] release the slot once', async (t) => { … })`. Keep tagged tests at file scope. Assert both the observable outcome and persisted side effects. An ID identifies intent. The reviewer checks whether the assertions prove the rule.

Use `apps/*/test/*.test.ts` for app tests and `test/*.test.ts` for integration. Use the existing [fixture](../../test/support.ts). Register cleanup before injecting faults. Avoid shared table truncation. Prefer condition-based waits with a deadline. Include at least one denied or conflicting path for access and state changes.

## Verification map

The baseline is [57a8266](https://github.com/GeekEast/nestjs-101/commit/57a8266). Each row identifies evidence for a particular business risk. It gives no percentage of code coverage.

| Scenario | Baseline | Executable evidence now |
|---|---|---|
| DTO validation | HTTP examples | [Unit tests](../../apps/api/test/edges.test.ts) for pagination, invalid dates and UTC grid |
| Organization permissions | Clinic and role restrictions | [Identity fixtures](../../test/accounts.test.ts), [record sharing](../../test/record.test.ts) and a separate [SpiceDB comparison](../runbooks/authorization.md) with controlled revocations and restart. The [projection model](../../formal/delivery/Authorization.tla) and [Temporal recovery exercise](../../test/authorization-sync.e2e.ts) cover stale writes and lost acknowledgments. |
| JWT guard | HTTP and session cases | [Guard unit test](../../apps/api/test/edges.test.ts) for expiry, clinic, roles and claims plus [HTTP denials](../../test/postgres.test.ts) |
| Transaction rollback | Covered | [SQL fault injection](../../test/postgres.test.ts) fails the outbox insert and checks five tables |
| Patient booking flow | Separate steps | [HTTP E2E](../../test/postgres.test.ts) discovers slots, books, moves, cancels and reads history on a loopback port |
| Multi-instance scheduling | Covered | [Replica races](../../test/postgres.test.ts) and [TLA+](../../formal/scheduling/Scheduling.tla) for both unique indexes and the publication foreign key. [Versioned moves](../../formal/scheduling/Reschedule.tla) cover two tabs editing one visit. [Generated ranges](../../apps/api/test/availability.property.test.ts) cover both Sydney clock changes. |
| Outbox and Inbox | Fixed retries and TLC | [Generated retries](../../test/delivery.property.test.ts), [TLA+](../../formal/delivery/Delivery.tla) and [Lean](../../formal/lean/CareFlow.lean) for unique stored IDs |
| Worker crash | Covered | [Real child exits](../../test/crash-worker.ts) before and after SQL commit, [system recovery](../../test/system.test.ts) and TLC crash cycles |
| Relay takeover | Expired claim | [Lease model](../../formal/delivery/Lease.tla) and [SQL race](../../test/cloud.test.ts) fence an old confirmation |
| Video admission and media | SQL authorization, race and retry tests | [Two browsers with self-hosted LiveKit](../runbooks/video.md) verify actual decoded video and audio |
| Waiting room | Integration race and rollback | [TLA+](../../formal/waiting/Waiting.tla) checks one visit per ticket and prevents a stale match removing the next patient |
| Circuit breaker | Half-open and recovery tests | [Unit tests](../../apps/api/test/domain.test.ts) include late success. [TLA+](../../formal/breaker/Breaker.tla) checks cooldown and a single probe |
| Preview release record | Generated histories and TLC | [Record tests](../../scripts/platform/preview-record.test.mjs) race two writers on a real Git branch and run four processes at once. [TLA+](../../formal/preview/Release.tla) checks late publications, closure and reopening |
| Reuse prediction for a preview image | Generated histories with a blind fingerprint | [Shadow tests](../../scripts/platform/preview-shadow.test.mjs) keep the real inputs of every commit apart from its fingerprint and run the added workflow steps against stand-ins. [Content tests](../../scripts/platform/image-content.test.mjs) read archives that tar itself writes |
| Event replay | Sample streams and bad versions | [Generated histories](../../apps/api/test/domain.property.test.ts) check every snapshot split. Lean proves `replay_append` |
| Stripe Sandbox | BIL-004 | [SQL and HTTP](../../test/postgres.test.ts) exercise signatures, expiry, clinic isolation, concurrent checkout, audit rollback and recovery. BIL-005 races two scanners across a provider timeout and verifies that neither staff nor patients can bypass the configured provider. BIL-006 adds [duplicate start and worker recovery](../../apps/api/test/notifications.integration.ts) and a [Temporal recovery exercise](../runbooks/durable-workflows.md) that replaces the workflow Pod while PostgreSQL stays up. The provider transport is stubbed. Verify the [hosted flow](../runbooks/product-acceptance.md#stripe-sandbox) separately. |
| Billing conservation | Invoice amount and payment race | [HTTP and SQL](../../test/postgres.test.ts) check patient ownership, immutable cents, retries across replicas and audit rollback. [Browser tests](../../apps/web/test/room.spec.mjs) lose a payment response. Lean proves `conservation` |
| Refund bound | Single successful refund | [Refund race](../../test/postgres.test.ts) rejects unpaid, repeated and unauthorized refunds. Lean proves `refund_bound` |
| Authorization policy | Endpoint denials | [Chart role and relationship matrix](../../apps/api/test/domain.property.test.ts), HTTP denials and Lean `chart_policy`, `notes_private` and `draft_hidden` |

[Visit preparation](../runbooks/product-acceptance.md#prepare-for-a-visit) uses the CLN-004 two-replica HTTP tests for stale saves, a concurrent start and role-specific projections. Intake freezes on start, independently of the clinician summary proofs. No new delivery event or appointment transition changes the protocol models.

The [visit history exercise](../runbooks/product-acceptance.md#visit-history-and-consultation-summary) pairs Lean `published_frozen` and `stale_review` with a two-replica SQL save race, an outdated completion, patient response checks and a [browser preview](../../apps/web/test/room.spec.mjs). The model abstracts the versioned text fields and assumes completion prerequisites. SQL and HTTP tests cover the unversioned lab path and actual response shapes.

The two additional protocol checks run separately with `pnpm model:check waiting` and `pnpm model:check breaker`. The former uses two matchers and two tickets with a fixed arrival order. Its negative controls disable ticket identity or delete the current head. The latter uses two callers and an abstract cooldown expiry. Its negative controls bypass the cooldown or allow concurrent probes. Both check safety. Neither proves fairness or latency.

`pnpm model:check billing` checks [one invoice](../../formal/billing/Checkout.tla) with one current attempt, mutually exclusive provider expiry and completion, and arbitrary confirmation retries. Removing the simulation fence, trusting a return or replaying a settlement each yields a counterexample. This establishes bounded safety only. Confirmation represents authenticated reads by a patient or the private scanner as well as signed webhooks. The model permits duplicate reads and arbitrary delays. The SQL test covers the claim interval and retry after provider failure. The Lean amount proof still applies to the local full-payment transition. It says nothing about Stripe delivery.

`pnpm model:check preview` checks how a preview release record is written, as [ADR 0028](../decisions/0028-preview-release-records.md) describes it. It uses one PR, two overlapping publications, two heads and one write by another PR. Its six negative controls drop the head check, ask before reading the branch, write without the tip that was read, reuse an image without an equal fingerprint, skip the second look after a write or leave an equal record without a new commit. Only the model checks that a recorded image matches the inputs of its head. The generated histories check the other four rules. It checks safety and assumes that a publication which pushed also finishes.

The [Lean file](../../formal/lean/CareFlow.lean) checks mathematical models. Replay assumes the same deterministic transition function on both sides of a split. Billing uses one fixed amount in integer cents and a full refund. Chart access assumes authenticated identities and covers one chart policy. The proofs do not establish equivalence to TypeScript or storage semantics. The pinned Lean 4.10 image requires Linux AMD64 or emulation.

## Authorization recovery

Run [the local exercise](../runbooks/authorization.md#recovery) separately from the default suite. IAM-013 models two workers, a grant followed by revocation, up to three graph writes, crashes and conditional acknowledgments. These are bounded safety checks without fairness or eventual recovery claims. Removing the write precondition permits an old grant to reappear. Clearing the whole queue loses a concurrent change. The integration test covers late SQL commits, a real Temporal retry and worker replacement. IAM-018 exercises actual HTTP decisions during a role change, consent withdrawal and graph outage. The Lean chart visibility theorem still covers the same role, clinic and assignment predicate. A graph grant alone cannot disclose chart fields.

## Reminder evidence

For CNT-003 pair [Handover](../../formal/delivery/Handover.tla) with real SQL, browser and worker tests. Remove the membership revision check or let a read close work to reproduce counterexamples. Exercise competing accepts and verify that a stale claim, withdrawal or a new conversation cannot widen rights. Existing Lean proofs govern other transitions.

For EVT-005 run [the notification lab](../runbooks/notifications.md). Generated tests cover lead times and exact window boundaries. Time skipping checks signal order, rescheduling, worker replacement and replay. The bounded [Reminders model](../../formal/delivery/Reminders.tla) interleaves claims, cancellations, stale wakes and crashes for two appointment versions and one reminder kind. Removing the version fence or uniqueness guard must produce a counterexample. SQL and browser tests cover isolation, read state and preference conflicts. No Lean theorem changes because the scheduling transition function is unchanged.

## Conditional writes and identity

Run [lost-response and randomized replay tests](../../test/reliability.test.ts) across two Nest replicas. Run [OIDC tests](../../test/oidc.test.ts) with the local issuer. They require PostgreSQL only. The scheduling TLC check compares atomic receipts with a split commit. A changed billing calculation or event interpretation would also require reviewing Lean. Neither changes here. A signed login checks the protocol. Authorization still requires the clinic, portal and member mapping.
