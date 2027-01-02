# Contributing to CareFlow

Use the pinned pnpm version and Docker Compose. Run `pnpm install --frozen-lockfile` from the root to install the workspace Node.js runtime. Use `pnpm exec node` for one-off scripts so they use the same runtime as CI. See [README](README.md) for the lab modes. GitHub Actions checks shared context on every pull request. No Git hook setup is required.

Use English throughout the repository, in commit messages and in pull requests. Run `pnpm language:check` locally. CI rejects non-Latin scripts and CJK punctuation. Reviewers check English usage, including text written in other languages with Latin letters.

All coding agents use [AGENTS.md](AGENTS.md). Codex users can review the [optional hooks](docs/engineering/context.md#level-0-local-agent-hooks) for rule hints at prompt time and a local policy check after edits.

## Updating runtime pins

[Renovate](renovate.json) checks Node.js, pnpm and pinned Compose and Dockerfile images every Monday at 03:23 UTC. To retry, run [Update runtime pins](.github/workflows/renovate.yml) on `main`. It uses the repository token, opens up to four concurrent PRs and never merges them. Approve the verification run when prompted. Review release notes and the diff before merging. The two Node.js declarations travel in one PR.

Major releases, application libraries, GitHub Actions and the updater image itself are outside this policy. Plan major changes separately. To refresh the updater, review the Renovate release, resolve its multi-platform digest and replace the workflow image. Run the workflow manually after merging.

For a manual update or recovery from a failed lockfile refresh, follow these steps.

- **Node.js** — Set `engines.node` and `devEngines.runtime.version` in [package.json](package.json) to the same exact release. GitHub Actions reads this file. Run `pnpm install`, review the lockfile and check `pnpm -r exec node --version`. Update the [Bazel toolchain pin](docs/engineering/bazel.md#conventions) in the same PR, including Renovate PRs.
- **Docker** — Use `docker buildx imagetools inspect <image>:<tag>` to find the top-level multi-platform digest. Update the matching `tag@sha256:…` in [compose.yaml](compose.yaml). Review release notes and data compatibility before upgrading a database or broker. A pinned digest stays fixed when the publisher updates the tag.
- **AWS Emulator** — The local Compose image is built from the [emulator Dockerfile](infra/local/emulator/Dockerfile). Review the [release](https://github.com/aws/aws-emulator/releases), pin the corresponding LTS RPM URL and SHA-256 together, then run `pnpm infra`, `pnpm test:system` and `pnpm cloud:check`. Renovate tracks the base image. Update the RPM manually.
- **Verification** — Run `pnpm install --frozen-lockfile`, `pnpm infra` and `pnpm verify`. Compose may recreate containers. Keep named volumes intact.

## Find the right context

| Question | Start here |
|---|---|
| What has shipped and what is still proposed? | [Product, Engineering and Design & UX roadmap](docs/product/roadmap.md) and [decision log](docs/decisions/README.md) |
| What does a term mean and who owns it? | [Glossary](docs/domain/glossary.md), [ontology](docs/domain/ontology.md) and [contexts](docs/domain/bounded-contexts.md) |
| What must remain true? | [Business rules and tests](docs/domain/business-rules.md), [events](docs/domain/event-catalog.md) |
| How should code be structured? | [Team conventions](docs/engineering/conventions.md), [workspace dependencies](docs/generated/workspaces.md) |
| Which tests, models or proofs fit this change? | [Selection guide](docs/engineering/testing.md#choosing-verification) and [existing coverage](docs/engineering/testing.md#verification-map) |
| Why this design? | [Architecture](docs/architecture.md), [ADRs](docs/decisions/README.md), [known gaps](docs/engineering/baseline.md) |
| What fails and how do we recover? | [Testing](docs/engineering/testing.md) and [runbook](docs/runbooks/delivery.md) |
| What must stay synchronized? | [Maintenance guide](docs/engineering/context.md) and [agent instructions](AGENTS.md) |

## Change workflow

Start with the [contributor journey](docs/runbooks/developer.md#contributor-journey). Use `pnpm dev:doctor change` for a local estimate of affected checks, then verify a Preview revision or investigate a Dev release with the same CLI.

1. Identify the context, concrete failure and existing rule IDs. Work on a focused branch. Write a regression test that demonstrates the behavior.
2. Change the implementation and its explanatory sources together. Use [the ADR template](docs/decisions/template.md) for durable changes to an ownership, consistency or operational boundary. Avoid a new ADR for a routine refactor.
3. Fetch the latest base with `git fetch origin main`. Run `pnpm context:review origin/main` and review the affected guidance. Run `pnpm context:sync` and include the resulting changes. Check the [PR policy](docs/engineering/context.md#level-2-required-policy) with `pnpm context:policy origin/main` and run `pnpm check`.
4. Run `pnpm check` and `pnpm test` for the baseline and fast app tests. For the full suite start isolated dependencies with `pnpm infra` and run `pnpm verify`. Use `pnpm cloud:check` for deployment changes. Report checks you could not run. Keep [lab faults](docs/labs.md) isolated and shared volumes intact.
5. Use focused Conventional Commits. Include the risk, verification and any migration or replay plan in the [pull request](.github/pull_request_template.md). Keep the branch current with `main` and wait for `verify`, Cloud preflight (`offline`) and `bazel-gate`. Review migrations and mixed-version compatibility here because approved application changes [promote automatically to Dev](docs/runbooks/dev-delivery.md). Check any [AI suggestions](docs/engineering/context.md#level-3-advisory-review) against the diff before acting on them.
6. Use the [product acceptance sequence](docs/engineering/conventions.md#product-feature-acceptance) for changes to a user journey. It covers Preview evidence, user acceptance, approval and post-merge Dev verification.

## Example

A change to permit variable appointment durations first affects SCH-001 and SCH-002. Add a conflicting interval test across two API instances. Update the database constraints, migration plan and slot definition. Revisit the fixed-grid decision in [ADR 0003](docs/decisions/0003-postgresql.md). The generator can locate the new enforcement site and tests. Only the author can explain how overlapping historical visits should migrate.
