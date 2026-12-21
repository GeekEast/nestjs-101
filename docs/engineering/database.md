# Persistence conventions

**PostgreSQL.** Add a new TypeORM migration and register it in [databaseOptions](../../apps/api/src/db/schema.ts). Keep `synchronize` disabled. Do not edit a migration that has been applied to shared data. Include backfill, compatibility and recovery steps in review. Prefer expand, migrate and contract for breaking changes.

Use composite tenant references and scoped predicates. Enforce race-sensitive rules with constraints or locks. For an existing visit lock its row before editing a chart, then use the transaction's manager throughout. Keep all lifecycle writes, audit and outbox intent in that transaction. A preflight read never reserves capacity.

**MongoDB.** Treat timeline activity as rebuildable. Upsert by event ID with insert-only effects. The waiting collection contains independent queue state and cannot be rebuilt from appointment history. A rebuild should use a separate target and compare by event ID before switching.

**Verification.** Run `pnpm test:db` against disposable databases, repeat migrations and inspect `pnpm reconcile`. A sequence number is not commit order. Never treat pending delivery as proof of SQL corruption. See [recovery](../runbooks/delivery.md).
