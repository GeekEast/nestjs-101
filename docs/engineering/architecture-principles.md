# Architecture principles

1. **Locate the invariant before choosing a service.** Ask which writes must commit together and who arbitrates concurrent attempts. A new module is usually sufficient until a measurable deployment or scaling requirement appears.
2. **Use the least elaborate boundary that protects the rule.** Simple directory operations may call TypeORM directly. Appointment rules stay independent of Nest, brokers and database libraries. Keep controllers focused on transport and application services on sequencing.
3. **Keep workspaces independent.** Neither app imports the other. Integration tests compose public entries. Shared packages never import applications. Keep contracts free of runtime dependencies. Use `workspace:*` plus matching TypeScript references for internal edges.
4. **Design for retries and ambiguity.** Name the deduplication key, state who owns it and distinguish acceptance from delivery. Keep remote calls outside SQL transactions. Use synchronous RPC only when the caller needs the answer immediately.
5. **Expose the trade-off.** An ADR should describe alternatives, rollback cost, test evidence and a trigger to revisit. Respect the learning path. The deployment diagram and the dependency graph serve different purposes.

A new action that crosses two contexts should explain its failure window, cancellation behavior and record visibility. Use [the existing cases](../architecture.md) as a review checklist.
