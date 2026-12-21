# Contributing to CareFlow

Use Node 24, the pinned pnpm version and Docker Compose. Install from the root with `pnpm install --frozen-lockfile`. See [README](README.md) for the lab modes. Run `pnpm context:install` once per clone to enable the [pre-commit hook](.githooks/pre-commit). Installation is local and refuses to replace existing hooks. CI also verifies contributions from clones without the hook.

## Find the right context

| Question | Start here |
|---|---|
| What does a term mean and who owns it? | [Glossary](docs/domain/glossary.md), [ontology](docs/domain/ontology.md) and [contexts](docs/domain/bounded-contexts.md) |
| What must remain true? | [Business rules and tests](docs/domain/business-rules.md), [events](docs/domain/event-catalog.md) |
| How should code be structured? | [Team conventions](docs/engineering/conventions.md), [workspace dependencies](docs/generated/workspaces.md) |
| Why this design? | [Architecture](docs/architecture.md), [ADRs](docs/decisions/README.md), [known gaps](docs/engineering/baseline.md) |
| What fails and how do we recover? | [Testing](docs/engineering/testing.md) and [runbook](docs/runbooks/delivery.md) |
| What must stay synchronized? | [Maintenance guide](docs/engineering/context.md) and [agent instructions](AGENTS.md) |

## Change workflow

1. Identify the context, concrete failure and existing rule IDs. Work on a focused branch. Write a regression test that demonstrates the behavior.
2. Change the implementation and its explanatory sources together. Use [the ADR template](docs/decisions/template.md) for durable changes to an ownership, consistency or operational boundary. Avoid a new ADR for a routine refactor.
3. Run `pnpm context:review origin/main` and review the affected guidance. Run `pnpm context:sync` and include the resulting changes. Use `pnpm check` for a fast static pass.
4. Start the isolated test dependencies with `pnpm infra` and run `pnpm verify`. A foreground API or worker is unnecessary. See [the lab exercises](docs/labs.md) for additional failure scenarios.
5. Use focused Conventional Commits. Include the risk, verification and any migration or replay plan in the [pull request](.github/pull_request_template.md). Test links are evidence to inspect, not a substitute for review.

## Example

A change to permit variable appointment durations first affects SCH-001 and SCH-002. Add a conflicting interval test across two API instances. Update the database constraints, migration plan and slot definition. Revisit the fixed-grid decision in [ADR 0003](docs/decisions/0003-postgresql.md). The generator can locate the new enforcement site and tests. Only the author can explain how overlapping historical visits should migrate.
