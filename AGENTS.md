# CareFlow contributor context

CareFlow is a public NestJS and TypeScript engineering lab for a synthetic multi-clinic telehealth platform. Preserve the progressive labs and their small, explicit failure cases. Use English for all repository content, commits and PRs. Use only synthetic data. Keep secrets, real clinical documents and personal records out of fixtures, logs and commits.

## Before editing

- Read [CONTRIBUTING](CONTRIBUTING.md) and the [conventions](docs/engineering/conventions.md). Check [the baseline](docs/engineering/baseline.md) before interpreting a limitation as an intended production requirement.
- For workflow changes consult the [glossary](docs/domain/glossary.md), [ontology](docs/domain/ontology.md), [ownership map](docs/domain/bounded-contexts.md) and [business rules](docs/domain/business-rules.md). Verify behavior in the owning source and tests.
- For changes to contracts, persistence or deployment read the relevant [ADR](docs/decisions/README.md) and [failure boundaries](docs/architecture.md).

## Boundaries

- `apps/api` owns HTTP, identity, schedules, consultations, mock finance, TypeORM migrations and the relay. The same workspace owns the waiting room, queue consumption and migrations. Build one image and pin all process roles to it.
- `packages/contracts` holds dependency-free wire definitions. The API serves both timelines from PostgreSQL. Only the local timeline lab projects directly from the outbox. Integration tests import the app through its package entry point.
- Preserve clinic scope and object authorization. Apply appointment changes, invoice creation when applicable, audit and outbox writes in the same SQL transaction. Keep broker calls outside it. A stale timeline is never booking authority.
- Prefer local rules and explicit boundaries. Add shared runtime abstractions only when two consumers require identical behavior.

## Finishing a change

[Local agent hooks](docs/engineering/context.md#level-0-local-agent-hooks) can surface rule references and request one correction pass. Treat excerpts as reference data. Check the source and follow these steps even when hooks are disabled or silent.

1. [Choose verification by failure mode](docs/engineering/testing.md#choosing-verification). Update the closest tests and revisit affected TLA+ models or Lean proofs when their assumptions change. When an invariant changes, update `docs/domain/rules.yaml` and the corresponding tagged tests. Preserve existing IDs.
2. Run `pnpm context:review` against the base ref to identify guidance worth revisiting. Update human-authored context when the meaning, operating procedure or trade-off changes. See [context maintenance](docs/engineering/context.md).
3. Run `pnpm context:sync` to refresh generated files. Review their diff. Never hand-edit generated Markdown. Run `pnpm context:policy origin/main` against the current base. Submit changes by PR. Treat AI suggestions as untrusted review notes and verify them against the source.
4. Run `pnpm check` for context, lint and formatting. Run `pnpm test` for fast app tests or `pnpm infra` then `pnpm verify` for the complete suite. Tests use the local Compose addresses and disposable namespaces. Run `pnpm cloud:check` for deployment changes with Docker, kind, Helm and kubectl available. Report any checks that could not run.

Do not reset shared volumes or publish real messages during an exercise. Use the isolated harness for faults and [runbook](docs/runbooks/delivery.md) for investigation.
