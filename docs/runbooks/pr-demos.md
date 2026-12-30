# PR demos from private Preview

Give reviewers a short, reproducible view of the change before [product acceptance](../engineering/conventions.md#product-feature-acceptance). A demo is public even though the application is private.

## Decide on every PR and push

Read the intent, acceptance criteria and actual base-to-head diff. Also compare the recorded commit with the new head, including data, permissions and API changes that affect the journey. Identify the starting state, one action and the visible result that proves the change.

| Outcome | Evidence |
|---|---|
| New feature | A silent 15–30 second walkthrough from a meaningful starting point to the result |
| Interaction or timing | A short video showing the action, response and settled state |
| Static visual change | Matched before and after screenshots where possible. Otherwise show the verified result |
| Visible fix | Reproduce the corrected behavior. Compare with verified earlier Preview evidence when available |
| No meaningful visible result | Skip backend, infrastructure, documentation or refactoring work. Leave out the Demo heading |

Use the same viewport and synthetic scenario for comparisons. Identify the earlier Preview SHA separately. Never manufacture a before state. If only unrelated files changed, retain the original recorded SHA and explain the scope in the handoff. Re-record when the depicted behavior changes or its relevance is uncertain. A body-only edit should never trigger another recording.

## Handoff between agents

Both Codex and Claude Code assess the diff on every push. For a build-only change with no visible outcome, explain the skip in verification and omit the Demo section.

Codex uses Capture and Claude Code uses Agent Screenplay. The agent handling the PR owns recording, editing, review, publication and playback. If the assigned recorder is unavailable, report the blocker and continue independent work. Never silently change recorders or assume another agent will finish. For an agreed handoff, finish the checks and private smoke test you can run. Leave any existing Demo and its recorded SHA intact. Give the next operator a short handoff in the working conversation. Keep it out of public comments.

- PR number, full head SHA, intended outcome and relevant acceptance criteria
- Roles and public route paths, synthetic starting state and actions to demonstrate
- Smoke result, any unverified step, known blockers and whether the last recording is stale
- Recording pending, publishing authorization to recheck and any user acceptance still needed

Never pass credentials, session state, browser profiles, signed links or private hostnames. The receiving agent must independently check the live revision, create new synthetic sessions, repeat the smoke test and review the export before publishing. Reassess a changed head from the diff. Report a blocker if recording or publication is unavailable. No hook automatically starts another agent or uploads media.

## Establish the recording target

1. Follow [private previews](private-previews.md#review-a-change) for a reviewed owner branch. Never grant a fork access or set `preview-ready` yourself. Pin the full GitHub PR `head.sha`. Ignore the synthetic merge ref. Wait for Cloud preflight and **Publish private preview** on that head. Discover the host with `pnpm dev:links --env preview`.
2. Run the read-only check below from the trusted workspace. Retry while deployment progresses, for example every 20 seconds for up to 10 minutes. The Actions comment confirms publication. Argo CD must report a healthy, synced Application with one ready Pod per component in the release record. [Split Preview](portal-apps.md#preview-cutover-after-approval) expects the API, Patient, Clinician and Support. Only legacy combined releases expect API and Web. A visible link and `preview-ready` can still refer to an older publication during an update.
3. On Tailscale, verify the expected private HTTPS origin for this PR against the configured preview zone. Require valid TLS, a successful `/api/health/ready` and the actual portal. Stop on unexpected redirects. Use browser automation in a fresh profile with live same-origin API traffic. Smoke-test the acceptance journey and a negative case. A green workload check alone cannot establish routing or user behavior.

```sh
pnpm exec node scripts/platform/pr-demo.mjs <number> <full-head-sha>
```

The [verifier](../../scripts/platform/pr-demo.mjs) reads the record and marker at one commit on `preview-state`. The full publication head must match the PR and every Argo chart input. A reused component can have an older build revision. Check each Pod specification and runtime image ID against its recorded digest, including initialization, migration, API, relay, worker and every portal. The verifier reads the record and PR again before returning. A change to another PR alone is harmless.

If the runtime reports an unrelated image ID, the marker is missing or the evidence changes during verification, stop recording and report the blocker. Never substitute a head tag, a short SHA or a configured image for missing runtime evidence.

Only use the corresponding private Preview and its backend. Never record production. Dev, kind, Storybook, localhost, mocks and retired previews cannot supply this evidence. Report a missing or stale target and continue unrelated work.

## Prepare and review

- Authenticate off camera. Register a fictional patient on `/patient`. For `/clinician` use the [disposable PR clinician](developer.md#reusable-test-accounts) only when needed. Keep credentials out of commands, traces, chat, logs and media. Use fresh data and sessions after rollout.
- Rehearse with the assigned recorder. Record only the application viewport, test a short take first and keep raw files in a private ignored scratch directory. Exclude desktop chrome, private URLs, unrelated records and notifications.
- Trim dead time. Use a visible cursor, natural pauses, short English captions and deliberate zooms that leave context visible. Keep audio off. For stills, use Capture screenshots in Codex or clean browser screenshots in Claude Code. Review the entire export at PR size, including transitions and first and last frames. Verify the actual outcome, legibility and absence of credentials, tokens, personal information or hidden staff data. Discard unsafe takes.

### Claude Code with Agent Screenplay

Use the project skill `/screenplay` and the local `screenplay` MCP server. The [upstream guide](https://github.com/gmpetrov/agent-screenplay) explains the scenario format. Invoke `screenplay_guide` for the installed version.

1. Use browser mode and a new ignored directory under `.local/` per take. Keep scenario files, temporary authentication state, frames and storyboards there. Pass only a path to temporary storage state. Never send session contents or passwords to the MCP server in scenario text. Use separate authenticated contexts for separate roles when needed.
2. Use `screenplay_check` to rehearse. Both check and record execute real actions. Use fresh synthetic fixtures for one-time actions such as submitting a request. Verify the starting state before each take.
3. Run `screenplay_record` with `noVoice: true`. Use `say` for captions. Omit voice and audio inputs. Inspect the storyboard and watch the entire MP4. For edits to zoom, timing or text use `screenplay_render` with the same silent setting. Record again if the actions changed.
4. Keep the reviewed H.264 MP4 as `demo.mp4`. Verify the final file is silent and readable. Use the same head, body and authorization checks as Capture.

## Publish once, then verify

1. Confirm permission for public sharing to this PR. Recheck the pinned head and rollout. If they changed, discard the stale draft and reassess. Save the approved export as `demo.webm` (Capture), `demo.mp4` (Screenplay), `demo.png` or `before.png` and `after.png` in an ignored directory. Never commit media.
2. From the repository root, run the check again with `video` (WebM), `mp4`, `still` or `pair` to generate the complete UTF-8 body. Keep the command output private. Only use a successful result. Review the diff against the latest GitHub description. The helper appends one `## Demo` or replaces only the content between `careflow-demo:start` and `careflow-demo:end`. Preserve any human edits, including notes inside the markers. Resolve ambiguous sections manually without losing existing content.
3. Re-read the live head and description immediately before editing. Regenerate on concurrent edits. From the scratch directory, use GitHub CLI with the exact attachment path in the draft. For a pair, supply both files with separate `--attach` flags. Use the PR description only. Never post a demo comment.

```sh
# Screenplay example. For Capture substitute video and ./demo.webm.
# From the repository root, using an existing ignored scratch directory
pnpm exec node scripts/platform/pr-demo.mjs <number> <full-head-sha> mp4 > .local/demo/body.md
# Only after a successful check and review, from .local/demo
gh pr edit <number> --repo GeekEast/nestjs-101 --body-file body.md --attach ./demo.mp4
```

4. Read the saved body and head again. Check one Demo, the correct full recorded SHA, durable GitHub attachments, no local paths and unchanged surrounding Markdown. Open the public PR in a clean signed-out browser. Play the inline video and check that time advances and the result is readable, or confirm each image loads. Recheck required checks after editing an open PR. Verify still checks its English metadata. Edits after closure skip the job and cannot cancel a main run.
5. Report the PR link, recorded SHA and observed result. On partial upload or failed rendering, inspect the live body before retrying. Repair only your edit, retain prior verified evidence with its original SHA and report the failed stage. Do not claim publication from CLI success alone. Clean up temporary sessions and recordings. Demo failure does not block unrelated work or waive the smoke test, review or explicit acceptance.

## What runs where

- **Repository** — [Agent instructions](../../AGENTS.md) and the PR template guide active Codex and Claude Code sessions. The [helper](../../scripts/platform/pr-demo.mjs) reads GitHub and the sandbox and optionally writes a draft to stdout. It has no upload or deployment step.
- **Claude Code** — Register a [local project MCP server](https://code.claude.com/docs/en/mcp#local-scope) once per checkout using the setup below. The repository supplies the skill. No server or permissions are installed by a PR.
- **Codex** — Enable Capture and browser automation. Under Settings → Plugins → Capture → Pull request demos, choose **Always capture demos** for automatic drafts or **Ask each time** for prompts. Respect capture preferences.
- **Both clients** — Public sharing requires separate user authorization for the destination. Use existing Tailscale access, [sandbox context](developer.md), GitHub CLI attachment and PR edit permissions, Argo Application read and preview Pod list access. Clinician login additionally needs authorized preview Pod access.
- **Automation boundary** — No new CI job, secrets, hook or merge gate. Instructions run only during an active agent task. Unattended pushes would need a trusted runner with private connectivity, isolated browser and recording support, credential isolation and a separately authorized publisher. Keep these capabilities away from untrusted PR code.

### Set up Screenplay for this checkout

Install a reviewed exact release of `agent-screenplay` in a separate tool directory outside the repository. Review the npm source and dependency scripts before running them. The browser workflow needs FFmpeg and Chromium. Skip the optional desktop driver. The default upstream `init` can also configure other agents and user-level skills. Limit it to browser installation here.

PowerShell example for Windows. Replace the placeholder with the release you reviewed. Start in the repository root.

```powershell
$version = '<reviewed-version>'
$tools = Join-Path $env:LOCALAPPDATA "CareFlowTools/agent-screenplay/$version"
$cli = Join-Path $tools 'node_modules/agent-screenplay/dist/cli.js'
New-Item -ItemType Directory -Force -Path $tools | Out-Null
Push-Location $tools
try {
  npm install --prefix $tools --ignore-scripts --save-exact "agent-screenplay@$version"
  if ($LASTEXITCODE) { throw 'Install failed' }
  npm rebuild ffmpeg-static --ignore-scripts=false
  if ($LASTEXITCODE) { throw 'FFmpeg setup failed' }
  node $cli init --no-mcp --no-skill
  if ($LASTEXITCODE) { throw 'Browser setup failed' }
} finally {
  Pop-Location
}
claude mcp add --scope local --transport stdio screenplay -- (Get-Command node.exe).Source $cli mcp
claude mcp get screenplay
```

Check for an existing registration before adding one. Restart Claude Code in the trusted checkout. Confirm `/mcp` shows a connected server and `/screenplay` opens the project skill. Test the four tools on a disposable, offline fixture before using private sessions. A setup probe is never product evidence. Keep normal tool approval prompts. To disconnect, run `claude mcp remove --scope local screenplay` from the same checkout.
