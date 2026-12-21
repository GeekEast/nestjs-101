# Persistence conventions

**PostgreSQL.** Add a new TypeORM migration and register it in [databaseOptions](../../apps/api/src/db/schema.ts). Keep `synchronize` disabled. Do not edit a migration that has been applied to shared data. Include backfill, compatibility and recovery steps in review. Prefer expand, migrate and contract for breaking changes.

Use composite tenant references and scoped predicates. Enforce race-sensitive rules with constraints or locks. For an existing visit lock its row before editing a chart, then use the transaction's manager throughout. Keep all lifecycle writes, audit and outbox intent in that transaction. A preflight read never reserves capacity.

**Local timeline.** Insert receipts by event ID and mark their outbox rows sent in one SQL statement. At startup the lab restores missing receipts for previously sent rows. Cloud workers must wait for actual delivery. Keep waiting tickets in PostgreSQL and consume the exact ticket in the booking transaction.

**Cloud.** Keep the relay and SQS call outside booking. Fence each sent marker with the lease token. The worker commits its SQL receipt before deleting the message. Review grants to all four database roles alongside schema changes. Never share one outbox between the timeline and cloud profiles.

**Verification.** Run `pnpm test:db` against disposable databases, repeat migrations and inspect `pnpm reconcile`. A sequence number is not commit order. Never treat pending delivery as proof of SQL corruption. See [recovery](../runbooks/delivery.md).
