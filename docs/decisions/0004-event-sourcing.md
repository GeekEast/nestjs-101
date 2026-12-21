# Replay appointment lifecycle only

Status · Accepted

## Context

A changed slot alone hides earlier appointments with the same identity. An ordinary audit trail has no guarantee that it contains the ordered inputs needed to rebuild current state.

## Decision

Record each accepted appointment change as a versioned fact. Derive state with one transition function for both replay and writes. Update a SQL snapshot in the same commit to support scheduling constraints. Charts, payments and audit records keep their own representations. Extending the stream to clinical text would expand its exposure and retention burden.

## Consequences

The [event catalogue](../domain/event-catalog.md) defines the supported shapes. Existing readers must handle old payloads. A missing version invalidates replay. The demo application only appends facts, but its database owner can mutate them. Snapshot drift requires investigation.

## Revisit

If payloads must change incompatibly, define an upcaster and rolling deployment plan first. Reconsider snapshot frequency if measured replay or write costs change.
