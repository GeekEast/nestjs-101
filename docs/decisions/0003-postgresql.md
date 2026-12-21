# Arbitrate scheduling conflicts in PostgreSQL

Status · Accepted

## Context

Two API processes can see the same available slot. A second conflict occurs when a patient books two different practitioners for the same time.

## Decision

For fixed UTC half-hour slots, use two partial unique indexes. Exclude cancelled visits. Lock the existing visit before mutating its lifecycle or chart. Persist the snapshot, fact, outbox reference, audit entry and applicable invoice in one transaction. An in-process mutex would protect only one replica.

## Consequences

Conflict is a normal 409. A blocked transaction can wait behind a competing write. Two valid moves can serialize and both succeed. [Reconciliation](../../apps/api/src/db/reconcile.ts) compares facts and snapshots without repairing either.

## Revisit

For variable duration, evaluate range exclusion constraints. For stale clients, add expected-version semantics. Require overlapping and adjacent-window race tests before replacing the current indexes.
