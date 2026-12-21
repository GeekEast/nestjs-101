# Keeping context current

Keep each fact in the smallest source that owns it. Review generated changes with the implementation. People own policy, terminology and design decisions.

## What updates automatically

| Source of truth | Derived view | Checked condition |
|---|---|---|
| Workspace manifests, pnpm globs and TypeScript references | [Dependency graph and scripts](../generated/workspaces.md) | Projects agree, internal edges use `workspace:*` and follow [the policy](../../scripts/workspaces.mjs) |
| [Rule registry](../domain/rules.yaml), implementation anchors and tagged tests | [Rule-to-test matrix](../domain/business-rules.md) | Each ID has one matching enforcement locator and at least one active test. Unknown IDs fail |
| [Wire contract](../../packages/contracts/src/index.ts) and [transition table](../../apps/api/src/appointments/domain.ts) | [Event catalogue](../domain/event-catalog.md) | Wire kinds and lifecycle keys agree. Payloads and routing suffixes come from TypeScript |
| Numbered decisions in `docs/decisions` | [Decision index](../decisions/README.md) | Unique four-digit numbers, title, recognized status and required headings |

**Manual refresh.** Run `pnpm context:sync` after changing the inputs. Only the four generated files are written and only when different. Review with `git diff`. `pnpm context:check` performs a read-only comparison and checks inline local Markdown links and heading references. No Docker services are needed.

## How GitHub Actions handles drift

[Verify CareFlow](../../.github/workflows/verify.yml) runs on pull requests, pushes to `main` and manual dispatch. The verification job has read-only repository access. It regenerates the four pages in a disposable checkout and compares them with the commit. Pull request summaries also identify guidance that merits human review.

- **Stale pull request** — The check fails and lists affected pages. Run `pnpm context:sync`, inspect the diff and commit it. Alternatively download the `context-patch` artifact from the Actions run within seven days. Extract it outside the checkout, inspect it and run `git apply --check /path/to/context.patch` then `git apply /path/to/context.patch` from the repository root. If the base changed, regenerate locally.
- **Stale main** — After the regenerated checkout passes all checks and tests, a separate job opens or updates a single PR from `automation/sync-context`. Review the diff, [approve the workflow run if prompted](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow) and merge the PR when satisfied. Keep manual edits off this bot branch. To retry, run **Verify CareFlow** from the Actions tab on `main`. A run against an outdated commit skips publication.
- **Invalid input** — Fix the source error shown in the log, such as a broken Markdown link or a rule without a test. Generation stops before writing a patch.
- **Current pages** — Verification continues through tooling, build and Docker-backed tests. A failed check blocks merging only if required by a branch rule.

**Permissions** — Keep the default workflow permissions read-only. Automatic PR creation needs the repository setting **Allow GitHub Actions to create and approve pull requests**. Only the publication job requests write access. It applies the four allowed paths from the same run and never executes the generator, approves a PR or merges changes. If publication fails, the artifact remains available for manual recovery.

**Migrating an older clone** — No local hook is needed. If `git config --local --get core.hooksPath` prints exactly `.githooks` from the former installer, run `git config --local --unset core.hooksPath`. Leave other hook managers intact. Local generation reads the whole working tree, so review partial commits carefully.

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
