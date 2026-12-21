# Keeping context current

Keep each fact in the smallest source that owns it. Review the generated changes with the implementation. There is no background agent rewriting policy and no CI credential with permission to push commits.

## What updates automatically

| Source of truth | Derived view | Checked condition |
|---|---|---|
| Workspace manifests, pnpm globs and TypeScript references | [Dependency graph and scripts](../generated/workspaces.md) | Projects agree, internal edges use `workspace:*` and follow [the policy](../../scripts/workspaces.mjs) |
| [Rule registry](../domain/rules.yaml), implementation anchors and tagged tests | [Rule-to-test matrix](../domain/business-rules.md) | Each ID has one matching enforcement locator and at least one active test. Unknown IDs fail |
| [Wire contract](../../packages/contracts/src/index.ts) and [transition table](../../apps/api/src/appointments/domain.ts) | [Event catalogue](../domain/event-catalog.md) | Wire kinds and lifecycle keys agree. Payloads and routing suffixes come from TypeScript |
| Numbered decisions in `docs/decisions` | [Decision index](../decisions/README.md) | Unique four-digit numbers, title, recognized status and required headings |

**Manual refresh.** Run `pnpm context:sync` after changing the inputs. Only the four generated files are written and only when different. Review with `git diff`. `pnpm context:check` performs a read-only comparison and checks inline local Markdown links and heading references. No Docker services are needed.

**Local automation.** Run `pnpm context:install` once. It sets `core.hooksPath` to `.githooks` for this repository only. The hook computes the documents from the Git index, stages only changed generated files and stops on conflicting unstaged edits to those files. Source files can be partially staged. Check the commit diff when using the hook. With an existing hook manager call `node scripts/context.mjs --staged` from the repository root. To remove this installation run `git config --local --unset core.hooksPath` if it still points to `.githooks`.

**CI.** [Verify CareFlow](../../.github/workflows/verify.yml) checks pull requests and pushes to main. It verifies committed output before building and runs the Docker-backed suites. On pull requests, changed paths prompt a human review in the job summary. Failed checks are reported by GitHub. Enforcing them as a merge requirement is a separate repository setting.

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
