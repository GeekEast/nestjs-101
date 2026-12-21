# Scope identities and records by clinic

Status · Accepted

## Context

The same demo login handle can exist at two sites. Tenant selection precedes authentication, and object permissions depend on who owns a particular visit.

## Decision

Share tables. Scope queries and composite foreign keys by clinic, compare the requested clinic to the verified actor and check assignment on each patient-facing operation. Allocate two durable Nest subtrees for immutable pricing policy only. Keep anonymous exercises in sandbox. Per-clinic databases would multiply migrations and local resources.

## Consequences

A missing predicate can still leak data. A role alone never establishes a care relationship. Demo credentials are intentionally shared across sites. See [IAM-001 and IAM-002](../domain/business-rules.md). Adding a tenant requires reviewing the allowlist, auth, policy, contracts and worker together.

## Revisit

Before accepting real records or onboarding dynamic clinics, decide how to enforce database-level isolation, support credential separation and bound or evict cached policy.
