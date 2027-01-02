# Team conventions

Use these defaults in new work. The [baseline review](baseline.md) separates current enforcement from open gaps.

| Concern | Team default | Evidence |
|---|---|---|
| Temporal-first | Start with Temporal for durable orchestration, signals, timers and recovery. Use replay-safe workflows, idempotent Activities, independent transactional handoffs and version checks. Keep simple reads and atomic domain decisions in their owning module. | [ADR 0050](../decisions/0050-temporal-notifications.md) |
| Self-hosted-first | Prefer an operable self-hosted component. Identify its owner, isolation, storage, upgrades and recovery. Document the capability gap, data boundary, cost and exit path before adding a hosted provider. | [Notification lab](../runbooks/notifications.md) |
| English only | Write identifiers, comments, tests, fixtures, UI and API messages, documentation, commit messages and pull requests in English. Keep agent prompt keywords in English. | `pnpm language:check` and PR review. Mathematical symbols and typographic punctuation are allowed. |
| TypeScript | Strict TypeScript. Narrow untrusted input. Give exported package contracts explicit shapes. Keep dependency versions in the pnpm catalog where shared. | Project references, ESLint and Prettier |
| Documentation | Link to the configuration that owns each version. Use [package.json](../../package.json) for pnpm and Node.js, [compose.yaml](../../compose.yaml) for service images and the [lockfile](../../pnpm-lock.yaml) for resolved dependencies. Generate any inline list of current pins from those files. Keep version details that explain compatibility, known issues or historical decisions. | `pnpm context:check` checks the root README for exact pnpm and Node.js versions and image digests |
| Vocabulary | Use the [glossary](../domain/glossary.md). Use PascalCase types, camelCase fields, singular names for entities and past tense for lifecycle facts. | Review wire compatibility before renaming |
| Ownership | Group behavior by [context](../domain/bounded-contexts.md). Prefer a pure function for a deterministic invariant and a provider for stateful dependencies. | [Dependency policy](../../scripts/workspaces.mjs) |
| Time | Accept explicit UTC instants. Format local time only at the edge. Scheduling uses half-hour UTC starts. | DTO and SQL constraints |
| Money | Use integer minor units. Keep existing lab charges in demo cents. Specify currency and rounding explicitly before handling multiple currencies. | Invoice tests |
| Security | Synthetic data only. Scope queries to the actor's verified clinic. Check resource ownership after grants. Exclude credentials, notes and profiles from integration events. | Negative access tests and payload assertions |
| Verification | Choose checks by failure mode. Pair protocol models and proofs with executable tests at the implementation boundary. | [Selection guide](testing.md#choosing-verification) and [verification map](testing.md#verification-map) |
| Local AWS | Use the pinned AWS Emulator with per-run credentials for AWS API tests. Exercise the actual operation and failure cases. Verify cloud permissions separately. | [Local AWS testing](../cloud.md#local-aws-testing) |
| Environment parity | Share infrastructure modules, service choices, permissions and release mechanics across Dev and Prod. Scale capacity and redundancy through reviewed profiles. | [ADR 0010](../decisions/0010-environment-parity.md) and [plan checks](../../scripts/platform/terraform-plan.mjs) |
| Engineering directory | Register shipping components, owners and runtime dependencies in the [catalog](../../catalog-info.yaml). Discover private URLs at runtime. Keep the directory independent of live credentials. | [Developer guide](../runbooks/developer.md) and `pnpm context:check` |
| Architecture as code | Keep one descriptor per shipping workspace. Declare runtime roles on their owning components, validate dependency directions and keep live data out of Git. | [Directory and live checks](../runbooks/developer.md) and `pnpm context:check` |
| UI | Use [@careflow/ui](../../packages/ui/src/index.ts), semantic tokens and accessible names on Web. Keep scheduling logic in the application. Cover new controls with stories and verify keyboard, narrow screens and error states. | [Design system](design-system.md), `pnpm storybook:build` and `pnpm test:ui` |
| API contracts | Generate the Cloud OpenAPI file and client types from the same Nest graph. Review compatibility before changing the provider or consumer. | [Contract workflow](api-design.md#cloud-contract-workflow), `pnpm api:check` and `pnpm api:diff` |
| Dev delivery | Review compatibility in the feature PR. Require `verify`, Cloud preflight (`offline`) and `bazel-gate`. Auto-merge only the validated single-record Dev promotion for the published chart revision and digest. Keep cluster credentials out of CI. Require approval for live Terraform changes. | [ADR 0011](../decisions/0011-dev-delivery.md) and [operator guide](../runbooks/dev-delivery.md) |
| Changes | Prefer focused Conventional Commits such as `feat(scheduling): enforce slot ownership`. Link changed rule IDs and decisions in review. | [PR template](../../.github/pull_request_template.md) |

Start with [architecture principles](architecture-principles.md), [API design](api-design.md), [database rules](database.md), [testing](testing.md) and [observability](observability.md) as relevant. Run `pnpm check` before the full Docker suite.

## Application use cases

- Follow [ADR 0058](../decisions/0058-application-use-cases.md). Group messages and handlers by business capability. Keep separate application files when a controller would otherwise own SQL or policy. A small feature may colocate its handlers. Register them only in the labs that load their dependencies.
- Controllers validate transport, apply guards, derive actor and clinic, map preconditions and format responses. Use a named command for a business mutation. Share it across portals. Keep locks, idempotency, audit, invoice and outbox atomicity in their existing transaction owner.
- Use a query handler for aggregated, scoped or replayed reads. A focused service can answer a simple lookup directly. Return a view and enforce access on every path. Audit reads when required. Never replay a command to refresh a view.
- Pass explicit inputs across the boundary. Keep request objects, cookies and raw tokens in transport adapters. Preserve the clinic policy at request scope. Do not depend on a background handler retaining request context.
- Verify each path with its real Nest module. Include a negative permission or conflict case and check the wire contract. Use the [architecture tests](../../scripts/context/application.test.mjs) for shared entry points.

## Identity and authorization

- Follow [ADR 0062](../decisions/0062-platform-authorization.md). Resolve the verified identity to one explicit organization membership. Use its member ID, clinic, role and grants. Never combine roles across clinics or infer identity from a handle, name, email, medical record link or browser input.
- Keep portal, session, clinic and role constraints in force together. Name permissions as `resource.verb` with an optional qualifier such as `appointment.create.on_behalf`. Use `@Requires` for Support routes. Require both the grant and the actor claim when a claim is specified.
- Use server-loaded resources for object checks. Recheck assignment, consent and state under the appropriate transaction locks. Keep field filtering, audit and business invariants in their owning modules. A patient chart read cannot expose private notes.
- Add positive and negative cases for a permission change. Cover the wrong clinic, unrelated actors and withdrawal of access. Run [the offline comparison](../runbooks/authorization.md) with `pnpm test:authorization` for the modeled permissions. Keep its synthetic data, credentials and endpoints out of API configuration. Do not add per-request shadow calls, silent fallback decisions or live data exports.
- For the [local projection](../decisions/0063-authorization-projection.md), invalidate in the owning SQL transaction, acknowledge each destination independently and re-read current facts on retry. Fence the graph write with its prior generation, then acknowledge only captured IDs. Never use a sequence or transaction ID as commit order. Keep secrets, direct identifiers, clinical text and graph tuples out of workflow history.
- [Sign in without a clinic](../decisions/0064-clinic-free-sign-in.md). Scope clinical traffic to one current membership. Keep pre-membership patient sessions out of clinical guards. Verify a service quote before creating a clinic profile. Resolve eligible workplaces server-side, rotate the current cookie on switch and discard the previous workspace cache. Test revoked bindings, stale tabs and unchanged session expiry.
- Recheck the bearer member, clinic and role against SQL. Enforce sharing and treatment in the request transaction even during a backlog. Exercise delayed writes, lost confirmations, role removal and [rebuilds](../runbooks/authorization.md#recovery) before changing the synchronization protocol.
- For [staff access](../decisions/0068-clinic-staff-access.md), recheck manager authority inside the transaction. Keep identity binding out of the manager UI. Revoke sessions and stale tokens on role or state changes. Preserve historical attribution.
- Follow [ADR 0066](../decisions/0066-authorization-enforcement.md) for local enforcement and [ADR 0067](../decisions/0067-dev-authorization.md) for private Dev. Start projection before enforcement. Keep graph writes out of the request path and the API identity. Let SpiceDB narrow named Support actions and cross-clinic disclosures only. Revalidate the principal and resource after a remote decision. Do not hold database locks during that call. Test a missing grant, revocation during the request, outage and recovery. Change role policy in reviewed code and assign staff within one clinic. Keep patient consent separate.

## Working across agents

- Use one private [CareFlow Studio artifact](../design-handoff/README.md) for product design. Organize pages by journey and place Desktop and Mobile side by side under each screen ID. Use the attached native CareFlow Design System for shared controls. By default, one request covers both widths. Duplicate the pair, use synthetic content and review both results together. Record any intentional exceptions. Codex implements approved differences in the existing Web application and verifies behavior, accessibility and responsive layout. Keep exports and private links out of Git.
- Keep [AGENTS.md](../../AGENTS.md) as the single project instruction source. Codex registers the [context runner](../../scripts/agent-hooks/run.mjs) in its hook manifest. Keep agent-specific registration separate from the runner. Never grant tool permissions, embed personal paths or commit local consent there.
- Start a fresh session from the repository root. Use a separate branch and worktree for concurrent work. Hand off the branch, revision, uncommitted changes, checks and remaining decisions. Recheck the diff before acting on another agent's report.
- Run the same verification even when hooks are disabled. For visible changes the current agent owns the [PR demo](../runbooks/pr-demos.md) through verified playback. Codex uses Capture. Report unavailable tools and agree on any [handoff](../runbooks/pr-demos.md#handoff-between-agents). A handoff or a recording grants no merge permission.

## Environment parity

- Keep [disposable previews](../decisions/0014-private-previews.md) separate from Dev and Prod. Use one fresh database and queue per preview, synthetic records only and a reviewed deployment template. Test the database reset when changing preview lifecycle or storage.

- Put service wiring in [shared modules](../../infra/modules/platform/main.tf). Keep project identity, state and credentials isolated in each root. Keep both provider lockfiles aligned.
- Adjust AZ counts, instance sizes, storage and replicas through the shared profile or chart overrides. Preserve managed NAT, private database access, encryption, queue semantics and workload identity. Document any service or protection exception, its failure mode and compensating verification in an ADR.
- Review both mock plans and render the same chart. Before a live change, inspect the target environment's own plan. Promote the same image digest. Exercise failover at the intended redundancy level before claiming resilience.

## Build and release boundaries

Prefer maintained, self-hostable tools that fit the existing release and trust boundaries. Identify the remaining project-specific rule before adding custom machinery. Test the integration and its recovery cost before adding a standing service.

Run `pnpm release:dependencies` for portal changes. Regenerate with `--write` after reviewing the operations. Keep the generated manifest in Git. Classify optional readers at their call sites and test the previous API and permission failures. See the [release rehearsal](../runbooks/release-rehearsal.md).

Build independently and serialize only eligible promotion proposals. Keep readiness waits outside the shared queue. After a restart or retry, re-read the pending candidate, protected base, API evidence and selected pin before writing. Keep the promotion App key in the main-only GitHub environment. Controllers must have no GitHub write credentials. Check wire compatibility at the selected Git revisions, including rollback, and render the selected chart. Expand first, exercise both reader generations and drain old clients and rollback targets before contraction. Keep the migration history immutable. Repair forward across a changed migration boundary. Rehearse permission denials, restart and duplicate completion before changing the control path. See [ADR 0075](../decisions/0075-release-verification.md).

Follow [ADR 0076](../decisions/0076-dev-blue-green.md). Use [pre-promotion analysis](../runbooks/release-rehearsal.md#ef-04--check-the-candidate-before-switching-traffic) for the Dev portals. Keep each candidate private. Prove its identity, page, bundle and proxied API before switching. Verify the stable Service selector and running digest after sync. Recover through the protected pin. Never force a failed analysis to pass.

Keep [release history](../decisions/0079-component-release-evidence.md) outside promotion. Record each selected component pin once. For portals check owned analysis and active routing. For API check migration and every enabled workload. Confirm running images and Argo CD independently. Keep incomplete observations out of healthy deployment durations. Report blocked releases and subsequent health separately from incidents. Check freshness and enforce bounded retention. Export only allowlisted release facts to DevLake. Keep the webhook private, separate collection from reporting and grant Grafana read access only to reporting views.

Bind private deployment feedback to the portal, attempt, source, base and both exact image pins. Count freshness from inspection. Read the latest result before queueing and before every write. Fail closed on missing, replaced or expired evidence and transport failures. Derive release inputs from trusted Git every time. Use the [hosted feedback procedure](../runbooks/release-rehearsal.md#e3--operate-hosted-feedback) in Dev. Only the existing App may advance the three protected candidate branches. Keep the observer image digest under operator control. Preserve the original timestamp and version on duplicate observations. Reacquire evidence outside the lock only for verified peer portal releases. Bound retries and inspect intervening history even when a rollback restores the same bytes. Keep the chart disabled by default for new installations and separate its operator permissions from the publisher.

- Give Patient, Clinician and Support their own composition roots. Share typed REST transport, session controls and design tokens. Extract genuinely shared features instead of importing a sibling workspace. Match Bazel inputs, Preview fingerprints, Dev selection and gateway asset prefixes. Run the [standalone checks](../runbooks/portal-apps.md) and retain the aggregate Web fallback until its retirement is approved. See [ADR 0060](../decisions/0060-portal-applications.md).

- Keep the [Dev Argo CD dashboard](../decisions/0046-private-argocd-dashboard.md) read-only. Bootstrap its identity and ingress separately under operator control. Keep release changes in Git and never grant a workload project deployment rights in the controller namespace.

- Declare direct dependencies in each manifest. Keep internal dependencies, TypeScript project references and the [allowed graph](../../scripts/workspaces.mjs) aligned. Import only package entry points. Introduce a shared UI or configuration package only for real consumers.
- Define explicit source inputs, pinned toolchains, frozen dependencies and separate output directories. Keep local credentials, environment files and host build output out of container contexts. Run compilation offline after fetching dependencies. Keep build targets independent of publishing credentials. These boundaries do not establish full reproducibility.
- Build release layers with Bazel and package them with BuildKit. pnpm owns the lockfile and the integration and browser harnesses. Update image input allowlists and publication paths together. Require `bazel-gate`, including the focused promotion check. A cache hit is not deployment evidence. See [ADR 0049](../decisions/0049-bazel-release.md) and the [Bazel guide](bazel.md).
- Build once per reviewed revision. Use separate digest and chart pins for Web and the backend. Shared inputs may rebuild both. Promote and revert them independently. Keep backend process roles on one digest. See [ADR 0015](../decisions/0015-web-delivery.md).
- Use relative `/api/` URLs. No deployment hostnames or secrets in client builds. Keep UI state local by default. Use Zustand for shared client state when needed, TanStack Query for server state and the router for URL state. Do not introduce Redux.
- Keep HTML and API responses out of caches. Only publish reviewed fingerprinted JS and CSS from the release image. Verify immutable keys before switching HTML, retain old assets for rollback and exercise both delivery modes. Keep Dev and review sites on the tailnet.
- Link to [canonical browser routes](../runbooks/web-delivery.md#browser-routes-and-saved-links) at `/patient`, `/clinician` and `/support`. Keep replaced links working. Limit cross-host redirects to the paired private Dev origins. Test route boundaries in Vite, Nginx and the shared preview gateway so browser routes cannot shadow API operations.

- [Portal sessions](../decisions/0023-portal-sessions.md) use the matching browser client, cookie and notification channel. Test portal sessions together in one profile and prove that signing out of one leaves the others live. Dev fixes the portal by private host. Local and PR routes include [/support](../decisions/0054-support-portal.md) on the same origin. Keep Support reads operational and clinic-scoped. Use existing care commands, version checks and audit for delegated changes.

### Portal navigation

Follow [ADR 0056](../decisions/0056-portal-navigation.md). Use React Router links or navigation inside a portal. Keep ordinary document links at the public directory boundary. ESLint checks portal anchors, hard redirects and manual history writes. Explain any external redirect exception at its call site.

Put shareable destinations in the URL, editing state in the owning component and reusable server reads in the current session's query client. Include every request argument in the query key and pass the cancellation signal to the API client. Invalidate affected reads after successful writes. Keep commands, authorization and booking or payment checks authoritative on the server. Never persist session data or drafts in browser storage.

On the first frame after an accepted tab change, render the destination heading and active tab together. The shared router uses `useTransitions={false}` because a deferred update can leave the previous page visible after the URL changes. Keep this immediate render small. Show a section skeleton for a pending first read and retain valid same-session cached lists during refresh.

Exercise slow navigation at desktop and mobile widths, back and forward, direct entry and session changes. See [the browser checks](../runbooks/product-acceptance.md#returning-to-a-portal).

## Video consultations

Keep [personal note templates](../decisions/0045-personal-note-templates.md) clinician-private and clinic-scoped. Use SOAP when there is no saved default. Follow a personal format across edits for the default, but pin a specific revision for manual and AI use during a visit. Resolve the current revision in the API and parse free text before drafting. Treat field requests and writing preferences as untrusted data. Apply missing evidence rules on the server. Rehearse only with fixed synthetic sessions and no provider or chart access. Keep policy and schema keys server-owned. Test stale edits, cross-owner requests, evidence checks and the absence of titles and fixed text from provider requests.

For [in-person notes](../decisions/0044-in-person-notes.md), show the booked practice from the appointment snapshot. Ask the patient separately before opening any shared microphone. Use one clinician-controlled microphone with no camera, subscriptions or patient media grant. Never infer speaker roles from voice clusters. Keep manual care available throughout.

- In private Dev only the replica committing a new grant may start a subscriber. Recheck the visit on every read, bound peer snapshots and renew against the database independently of notifications. Keep speech out of logs, durable events and database tables. See [ADR 0041](../decisions/0041-dev-speech.md).

- Use [isolated preview media](../decisions/0039-preview-media.md) for trusted owner PRs. Keep the wildcard private key at the edge and room signing keys disposable. Preserve zero outbound connections from the preview namespace.

Keep AI notes optional and independent of device permissions and treatment. Scope [demo consent](../runbooks/video.md#rehearse-ai-notes-consent) to the current arrival. Never use `demo-v1` to start a worker, capture audio or send data to a provider. Real processing requires a separate notice and fresh consent.

Follow [ADR 0040](../decisions/0040-local-speech.md) for synthetic English speech. Use a disposable listen-only participant after a committed local grant. Never persist audio, log transcript text, infer a person from a voice or write a draft to a chart automatically. Exercise both microphones, withdrawal, and review on the deployed preview. Keep native speech libraries inside the subscriber process.

Require [provider consent](../decisions/0043-template-notes.md) before streaming or drafting externally. Test cross-replica withdrawal during generation. Resolve versioned templates on the server, validate source references and retain explicit clinician review. Never send provider credentials to Preview, Web or a release job.

Keep [transcript corrections](../decisions/0047-transcript-review.md) in the active clinician workspace. Bind edits to final statements and the original arrival. Preserve the microphone and captured text for comparison. Restart an expired review explicitly. Never infer a clinical role from a cluster, carry a correction to another turn or attach original evidence to edited prose.

- For the private Dev experiment, separate the external signalling path from authenticated internal HTTPS room management. Project the public leaf only to the API and keep media credentials out of Git, Terraform, Preview and Web. Follow the [activation and rollback procedure](../runbooks/media.md#livekit-activation). Verify decoded frames and audio energy in both directions before reporting a call as working.

- Keep the [Dev media pool](../decisions/0038-media-pool.md) isolated from business workloads. Require an explicit activation review, one private endpoint per media server and a verified drain before upgrades. Run the [media checks](../runbooks/media.md) when changing either chart, operator wiring or transport policy.
- Follow [ADR 0037](../decisions/0037-video-consultations.md). Self-host locally and keep the hosted option configuration-driven. Supply management and browser origins separately through Nest. Use one LiveKit adapter for both. Isolate SDK imports to the media adapter and Web video feature.
- Authorize the verified portal, participant, active video booking and current arrival on the server. Grant microphone and camera publishing only for that room. Keep signing secrets on the server and join credentials in memory. Never log tokens, media or patient names.
- Ask for devices only on explicit action. Keep device preview local. A disconnect, a leave and a video end must never complete a consultation or create an invoice. Keep external room management outside SQL transactions. Recheck access after provisioning and retry failed closure.
- Run [the two-browser exercise](../runbooks/video.md) for transport changes. Include denial, stale access, concurrent termination, session expiry and disabled-provider checks. Browser mocks alone do not verify media. Drain rooms and verify the target before changing provider credentials or endpoints.

## Product feature acceptance

Use the [shared roadmap](../product/roadmap.md) to agree on product scope, engineering risks and desktop and mobile acceptance. Review related E and D findings when changing a capability. Keep remaining checks visible, link the delivery PR and [review the decision status](context.md#product-roadmap-and-decisions). Keep user acceptance separate from implementation status.

1. Exercise the user journey locally with synthetic data. Cover a happy path and a failure or isolation boundary. Open a draft PR and review CI, including the disposable kind check.
2. For trusted owner branches, follow the [private preview runbook](../runbooks/private-previews.md). Smoke-test the current head over Tailscale. For visible changes, capture a [PR demo](../runbooks/pr-demos.md) against that revision or report the blocker. Obtain explicit user acceptance on that revision before merging. Repeat after a push. Keep untrusted changes in kind and arrange a supervised local review instead.
3. Complete code review and required checks. Obtain explicit merge approval separately from product acceptance. Follow automatic Dev promotion for each affected component. Verify the released revision with `pnpm dev:release`, run `pnpm dev:doctor --env dev` and repeat the feature smoke test through the Dev entry point.
   Use the [Dev portal smoke test](../runbooks/dev-portals.md) on a trusted Windows checkout to check four isolated identities across three portals before the feature-specific journey. For handover, add the second North clinician with `pnpm dev:smoke --with-peer`. Use two distinct clinician bindings and separate sessions. Verify that an offer alone grants no access and that returning the item ends access. Keep manager and reception distinct. Verify both allowance and denial without changing staff or billing. A provider-only check, a local rehearsal and a Preview pass each have a narrower scope than Dev verification.
4. Record sanitized evidence and ask the user to confirm the Dev journey before marking the feature done. On failure, hold acceptance and fix forward or revert the affected release through a PR. Keep credentials, private hostnames and personal data out of GitHub.

Documentation and platform changes should describe their own verification and rollback. Mark inapplicable product gates with a reason.

## Clinical work and temporary cover

[Visit files](../decisions/0081-clinical-files.md) have a narrower audience than tasks. Check the original completed visit pair and current clinic membership on each request. Quarantine until both content checks succeed. Fence late verdicts and authorize each download against current state and database time. Commit audit and removal together. Keep file bytes and names out of messages, telemetry, workflow history and draft generation. Use [synthetic fixtures](../runbooks/clinical-files.md) only.

Place memory-intensive asynchronous processors on a dedicated Temporal queue when HTTP scaling would duplicate expensive resources. Reuse the release image and deploy a separate process with a scoped database identity. For visit files, keep one private scanner beside the file worker. Never expose the scanner over a Service. Check the active queue, scanner freshness, access denial, stalled claims and workload placement before claiming a capacity saving.

Follow [ADR 0073](../decisions/0073-clinical-safety-net.md). Derive current rights on the server before projecting a list, count, detail or action. Lock and recheck the item and membership on writes. Use item revisions for competing decisions, membership revisions for grants and database time for expiry. Keep manager routing separate from clinical content. Test suspension, reactivation, late replies and absence of a fallback.

Treat reading, acknowledging a review, documenting a discussion and closing a follow-up as separate facts. Timers can raise reminders. Only an authorized clinician can record an outcome. Keep workflow inputs, audit reasons, URLs and logs free of clinical text.

## Preserving work during changes

Follow [ADR 0072](../decisions/0072-in-progress-work.md) for inbox reads, private reply edits and settlement. Test stale revisions, lost responses, identity boundaries, long threads, tied sort keys and large text. Keep search terms and drafts out of logs and persistent browser storage. Restore focus to the selected heading and return to the original row when available.

For independent releases document required operations and exercise the previous API. Use the [release procedure](../runbooks/dev-delivery.md) for new hard dependencies and rollback. Preserve in-flight Temporal histories, test replay and budget each provider path against the claim lease. Check missing samples separately from empty work queues.

## Reliable HTTP commands

- Use the [problem contract](../decisions/0055-request-reliability.md) for API failures. Branch on code and status, never localized detail. Correlate reports by request ID. Keep server exceptions, provider data and arbitrary request values out of responses.
- Give each user intent a fresh key on supported commands. Reuse a key only with the identical payload and preconditions. Keep the effect and receipt in one transaction. A replay describes the original result. Read current state separately.
- Check the reviewed scheduling tag under the visit lock. Keep legacy clients working during rollout. Refresh after a conflict and require a new decision. Never retry all writes in generic middleware.
- Keep identity proof separate from membership. Use the [hosted login rehearsal](../runbooks/hosted-login.md) before enabling an issuer. Keep OIDC off in PR sandboxes. Never infer a role or link a clinic from an email address. Limit [self-service enrollment](../decisions/0057-patient-onboarding.md) to a fresh patient with a verified, one-use browser proof. Test competing submissions across API replicas. Enforce the [hosted patient provider](../decisions/0059-patient-provider.md) on the server, including pending enrollment and restored sessions. Keep shared staff connections available.
- Follow [ADR 0065](../decisions/0065-dev-portal-tests.md) for unattended Dev tests. Reserve the separate application and closed database connection for three synthetic subjects. Require the original authorization code flow, an exact callback, a separate browser context per role and a live, pinned membership on each request. Never put operator credentials into a PR runner. Report the failing stage without login URLs, cookies or credential values.
## Time-limited appointment offers

Follow [ADR 0080](../decisions/0080-cancellation-offers.md) and SCH-010. Lock the slot before updating a decision. Keep receipt, offer consumption and the confirmed appointment in one transaction. Filter holds from every booking surface and keep database guards during mixed releases. Use database time for decisions. Give stale screens a recovery path without automatic resubmission. A worker retry must never extend a deadline or reserve an opening that already returned to the public.

Keep read models rebuildable. A message advances the derived entry revision. A cover change alone must leave the message receipt intact. Verify the backfill, authorization, paging and [performance drill](../labs/inbox-performance.md) before changing the inbox query.
