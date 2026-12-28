# Prefer Temporal and self-hosted infrastructure for durable workflows

Status · Proposed

## Context

An appointment may move while a reminder sleeps. A process timer loses its deadline on restart. The existing SQS activity consumer has its own independent acknowledgement and cannot prove that a durable timer was accepted. A hosted orchestration or messaging account would add another operator and another destination for data.

## Decision

**Temporal-first.** Use Temporal by default when work outlives an HTTP request and needs durable waits, correlated signals, retries or recovery across steps. Keep pure decisions deterministic. Perform I/O in Activities. Leave synchronous authorization, validation, reads, constraints and single-transaction changes in NestJS and PostgreSQL. A workflow may propose work, but the current SQL state decides eligibility.

**Self-hosted-first.** Prefer infrastructure we can run, test, observe and recover ourselves. Before adding a managed dependency document the operational gap, residency, cost and exit path. A self-hosted service still needs an owner, resource limits, upgrades and a recovery drill. Reuse existing services where they meet the need.

Use one signal-driven workflow ID per clinic and appointment. In enabled environments, write a separate destination intent in the same transaction as each appointment fact, audit and SQS outbox. The notification relay acknowledges only the matching lease after Temporal accepts the signal. Duplicate and reordered signals are normal. Re-read the current version under a shared appointment lock before inserting a notification and before reserving email. The receipt key is unique per appointment, version and kind. An already reserved external effect may finish after a subsequent change.

Keep only opaque identifiers, clinic, version, timing and routing decisions in workflow history. Load contact-free email content in the Activity. Mailpit captures synthetic mail through its local API. No SMTP relay, patient address, chart, video transcript or public console is required.

## Consequences

The same API image can run an independent local worker or host it alongside the isolated review worker. Time skipping, worker replacement and SQL fault tests exercise separate boundaries. A slow notification service delays reminders but cannot roll back appointments. Skip superseded changes and expired windows instead of flooding patients after an outage. In-app delivery stays available while capturing email retries. An unconfirmed send is reconciled by tag or reported as uncertain. This favors avoiding duplicate mail over retrying an ambiguous handoff.

Local Compose and PR Pods use the Temporal CLI development server with SQLite for synthetic fixtures. Preview scratch storage is disposable. These settings are unsuitable for a persistent shared service. Existing Dev capabilities, queue exercise and payment reconciliation stay unchanged.

## Revisit

Before Dev enablement, assess separate PostgreSQL persistence and visibility stores, least-privilege identities, TLS, recovery, retention, workflow replay compatibility, task lag and capacity. Review a real delivery provider separately with address verification, consent and provider idempotency. [Run the lab and failure exercises](../runbooks/notifications.md).
