# Generate verifiable facts and review design intent

Status · Accepted

[ADR 0007](0007-context-actions.md) replaces the hook and CI delivery mechanism. The ownership and generation decisions below still apply.

## Context

The API and worker share an event contract, and examples evolve across labs. Copying contracts into prose can silently leave contributors and agents reasoning from stale documentation.

## Decision

Keep one pnpm workspace. Share only wire definitions and the reused projector. Check the package graph with TypeScript, lint and manifest validation. Derive catalogues from code, test tags, the rule registry and ADR headers. Contributors own the meaning of the rules, operational trade-offs and conceptual model. A local hook can regenerate staged documentation. CI reads and verifies it without repository write access.

## Consequences

Generated diffs are reviewable with the implementation. Test links demonstrate traceability without proving the assertions are sufficient. The generator understands a small set of explicit source shapes. Change its tests alongside new patterns. There is no universal shared ORM model or runtime ontology service.

## Revisit

Extract a small shared kernel only after two owners need identical behavior and can agree on its versioning. If repeated manual reviews miss semantic drift, add a narrow executable check for the failure observed.
