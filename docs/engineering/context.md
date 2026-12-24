# Keeping context current

Keep each fact in the smallest source that owns it. Review generated changes with the implementation. People own policy, terminology and design decisions.

## What updates automatically

The [Cloud API workflow](api-design.md#cloud-contract-workflow) validates the committed specification and client separately. Regenerate both with `pnpm api:generate`. The documentation bot never updates contract baselines.

| Source of truth | Derived view | Checked condition |
|---|---|---|
| [Ingress](../../infra/tailscale/ingress/services.yaml), local lab configuration and [paths](../../scripts/platform/directory.mjs) | [Environment directory](../generated/environments.md) | Declared Dev services, short host labels and loopback observation ports agree. Private URLs are discovered only at runtime. |
| [Catalog descriptors](../../catalog-info.yaml) and workspace manifests | [Software catalog](../generated/software-catalog.md) and [system dependencies](../generated/system-dependencies.md) | Shipping workspace coverage, identities, owners, systems, API providers and dependency targets resolve. See the [maintenance steps](../runbooks/developer.md#updating-the-directory). |
| Workspace manifests, pnpm globs and TypeScript references | [Dependency graph and scripts](../generated/workspaces.md) | Projects agree, internal edges use `workspace:*` and follow [the policy](../../scripts/workspaces.mjs) |
| [Rule registry](../domain/rules.yaml), implementation anchors and tagged tests | [Rule-to-test matrix](../domain/business-rules.md) | Each ID has one matching enforcement locator and at least one active test. Unknown IDs fail |
| [Wire contract](../../packages/contracts/src/index.ts) and [transition table](../../apps/api/src/appointments/domain.ts) | [Event catalogue](../domain/event-catalog.md) | Wire kinds and lifecycle keys agree. Fact fields come from TypeScript. Review the SQS ID-only payload separately |
| Numbered decisions in `docs/decisions` | [Decision index](../decisions/README.md) | Unique four-digit numbers, title, recognized status and required headings |

**Manual refresh.** Run `pnpm context:sync` after changing the inputs. Only the generated files are written and only when different. Review with `git diff`. `pnpm context:check` performs a read-only comparison and checks inline local Markdown links and heading references. No Docker services are needed.

## Level 0 local agent hooks

These optional hooks run inside an agent session. They need Git, Node 24 on PATH and `pnpm install --frozen-lockfile`. Review the [runner](../../scripts/agent-hooks/run.mjs) and the project configuration before trusting a checkout. Keep `origin/main` fresh with `git fetch origin main`.

Codex loads `.codex/hooks.json` in a trusted project. Use `/hooks` in the CLI to review and trust each new or changed definition. See [Codex hooks](https://learn.chatgpt.com/docs/hooks).

**UserPromptSubmit** matches rule IDs and [English keywords](../../scripts/agent-hooks/guidance.mjs). Try `allow partial refunds` or `worker crash after inbox write`. The hook supplies up to four current rule excerpts with source paths and pointers to relevant tests, decisions or formal checks. Exact IDs take priority. Unmatched prompts receive no guidance. Review aliases and evidence pointers when rules or models move.

**Stop** compares HEAD and Git status metadata with the start of the turn. After a change it runs the read-only context policy against the local merge base with `origin/main`. Without that base it runs only the static check and reports the limitation. A failure requests one more pass. For example, changing BIL-002 and refreshing the catalogue still requires a changed tagged test. A missing checkpoint, unchanged turn or active continuation cannot trigger another pass.

The CareFlow context runner stores only a metadata digest in a per-session temporary file, removed at Stop. An interrupted turn may leave a digest behind. The runner never logs prompts, calls a model, fetches, stages or edits project files. Concurrent edits can trigger a check, and preserved timestamps can hide a change. The policy checks the whole checkout and may surface earlier failures. Review ownership before fixing them. Follow the usual test workflow and required CI even when local hooks pass. Run `pnpm test:context` to exercise both context events in disposable Git repositories without a live agent.

### Optional design checks in Codex

CareFlow also registers [Impeccable](https://github.com/pbakaus/impeccable) for direct UI edits. **PostToolUse** checks edits made through Edit, Write or apply_patch. A separate **Stop** handler checks the touched UI files together. Both skip a checkout without the local skill. Edits through shell commands or an external editor can be missed. Use a manual scan for those changes.

1. From the repository root, install the project skill with `npx skills add pbakaus/impeccable --skill impeccable -a codex`. Verify the launcher under `.agents/skills/impeccable/scripts/` and review the manifest before trusting it. The launcher can download a checksum-verified engine. Hooks run with your local permissions and network access.
2. Run `.agents/skills/impeccable/scripts/impeccable hooks on` from the root. On Windows use `.\.agents\skills\impeccable\scripts\impeccable.cmd` as the launcher. Confirm `hooks status` reports `.agents: wired`. Reload Codex and review the two design commands in `/hooks`. Start Codex at the repository root so both relative paths resolve.
3. Run the launcher with `detect apps/web/src packages/ui/src` to review UI sources manually. Check findings against the [design system](design-system.md) and rendered desktop and mobile flows. Keep the local check advisory. CI and user acceptance still apply.

Only the manifest and shared detector settings belong in Git. Keep the installed skill, cache, reports and user consent local. To skip design checks in a single session, start Codex with `IMPECCABLE_HOOK_DISABLED=1`.

## Level 1 generated context

[Verify CareFlow](../../.github/workflows/verify.yml) runs on ordinary pull requests, pushes to `main` and manual dispatch. The verification job has read-only repository access. It regenerates the generated pages in a disposable checkout and compares them with the commit. Pull request summaries also identify guidance that merits human review.

- **Stale pull request** — The check fails and lists affected pages. Run `pnpm context:sync`, inspect the diff and commit it. Alternatively download the `context-patch` artifact from the Actions run within seven days. Extract it outside the checkout, inspect it and run `git apply --check /path/to/context.patch` then `git apply /path/to/context.patch` from the repository root. If the base changed, regenerate locally.
- **Stale main** — After the regenerated checkout passes all checks and tests, a separate job opens or updates a single PR from `automation/sync-context`. Review the diff, [approve the workflow run if prompted](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow) and merge the PR when satisfied. Keep manual edits off this bot branch. To retry, run **Verify CareFlow** from the Actions tab on `main`. A run against an outdated commit skips publication.
- **Invalid input** — Fix the source error shown in the log, such as a broken Markdown link or a rule without a test. Generation stops before writing a patch.
- **Current pages** — Verification continues through PR policy, tooling, formal checks, build and Docker-backed tests.

**Permissions** — Keep the default workflow permissions read-only. Automatic PR creation needs the repository setting **Allow GitHub Actions to create and approve pull requests**. Only the publication job requests write access. It applies the allowed generated paths from the same run and never executes the generator, approves a PR or merges changes. If publication fails, the artifact remains available for manual recovery.

**Migrating an older clone** — No local hook is needed. If `git config --local --get core.hooksPath` prints exactly `.githooks` from the former installer, run `git config --local --unset core.hooksPath`. Leave other hook managers intact. Local generation reads the whole working tree, so review partial commits carefully.

## Level 2 required policy

The [main ruleset](https://github.com/GeekEast/nestjs-101/settings/rules/30096724) requires a PR, an up-to-date branch and passing GitHub Actions `verify` and `offline` checks. Cloud preflight supplies `offline`. The [Dev release checks](../../.github/workflows/dev-promotion.yml) supply both on exact publisher commits. It requires no additional approver. There is no direct push path. Fork maintainers must configure this setting separately.

On ordinary PRs and automatic Dev promotions, [policy](../../scripts/context/policy.mjs) compares the checkout with the merge base of the PR target and HEAD. To reproduce it locally, fetch the target, run `pnpm context:sync`, then `pnpm context:policy origin/main`. This includes working tree changes. Pushes to main and manual verification still run the static checks.

| Change | Required evidence |
|---|---|
| Repository language | Use English throughout. `pnpm language:check` checks tracked paths and text, including hooks and fixtures. The verify job also checks PR titles, descriptions and new commit messages. Reviewers check language and clarity where scripts overlap. |
| Business rule | Retain IDs and point to an app or package source file. A new rule needs a tagged test. Changing the statement of an existing rule requires a new or changed callback tagged with its ID. Moving its source anchor alone is fine. |
| Wire contract entry point | A change beyond comments or formatting needs a new or changed API or integration test callback. Review backward compatibility explicitly. |
| Accepted decision | Preserve its path and Decision section. To replace it, add an accepted ADR, mark the old one Superseded and link both ways with relative filenames. |

Use a top-level `test('literal title', callback)` with an inline function. Renaming, moving or commenting a test cannot stand in for changing the callback. An unrelated callback can satisfy the wire check, and neither check measures assertion quality. Reviewers still check the behavior.

## Level 3 advisory review

[Review context with AI](../../.github/workflows/context-ai.yml) runs separately when a PR opens, reopens or receives commits touching selected code, tests, tooling, guidance or formal files. Generated-only changes are excluded. Open the run **Summary** or download **context-review** within seven days. The workflow can also run manually against a base commit or ref. The default `HEAD^` compares the selected commit to its first parent.

The [sampler](../../scripts/context/semantic.mjs) takes up to six changed files, prioritizes source and selects up to twelve matching lines from current guidance, rules, ADRs and formal models by word overlap. Each of up to two suggestions must quote text from an added line alongside a guidance excerpt. This omits deletion-only conflicts. Check the actual diff and surrounding text. For example, partial refunds would challenge BIL-002 and the Lean assumptions, but would not by themselves prove that invoice amounts were mutated. Empty results, skipped runs and failures give no assurance. Only people edit policy. AI cannot approve, merge, commit or block a PR.

For an optional local run, commit the branch changes and run `pnpm context:ai origin/main` with Docker and curl. Only committed changes are sampled. The [runner](../../scripts/context/inference.mjs) downloads a pinned llama.cpp image and roughly 2.5 GB of Qwen3-4B-Instruct-2507 weights. It checks the model SHA-256 on every use and caches the file in `~/.cache/careflow-context` (override with `CAREFLOW_MODEL_DIR`). Review the image digest, model revision and checksum together when upgrading. Inference runs offline with only the weights mounted. Use synthetic data even in comments. Treat input and output as untrusted.

## What needs judgment

| When changing… | Review… |
|---|---|
| Identity, relationships, lifecycle or roles | Glossary, ownership, ontology, denied paths and rule assertions |
| Storage, contracts or broker behavior | ADRs, rolling compatibility, replay and recovery runbook |
| Dependencies, package boundaries or commands | README, agent instructions, architecture and CI |
| Logging or audit | Sensitive fields, retention, access and [operational evidence](observability.md) |

Run `pnpm context:review origin/main` locally to preview the prompts against a base ref. The script reads tracked changes, including modifications in the working tree. Stage new files first. Explain deliberate exceptions in the PR. Path prompts cannot detect changed business meaning, and an ID in a test cannot prove adequate assertions.

## Adding a rule or decision

- Give the invariant a stable ID such as `SCH-005`. Add its statement, repository-relative source file and a unique, durable line fragment to the YAML registry. Avoid numbers as locators. Tag a top-level Node test with a literal name, for example `test('[SCH-005] stale version is rejected', async (t) => { … })`. Multiple IDs are separated by spaces inside one pair of brackets. Never repurpose retired IDs.
- Copy [the template](../decisions/template.md) to the next four-digit filename. Use Proposed, Accepted, Rejected or Superseded. Link replacements in both records. Preserve the reasoning behind older decisions.
- Keep the contract definitions explicit. The generator reads the current literal event tuple, state pairs, interface, request type and namespace suffixes without executing application code. If a representation changes, update its reader and [tests](../../scripts/context/context.test.mjs) in the same change.
