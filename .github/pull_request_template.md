## Intent and trade-offs

Which user-visible behavior or engineering decision changes? What can fail, and how do we recover?

## Context review

- [ ] Identify the affected bounded context and invariant IDs. Explain any intentional behavior change.
- [ ] Review affected Product, Engineering and Design & UX [roadmap rows](https://github.com/GeekEast/nestjs-101/blob/main/docs/product/roadmap.md), remaining checks, delivery evidence and related decision statuses.
- [ ] Review generated changes, including message compatibility and the tests behind each rule.
- [ ] Update the glossary, ontology, conventions, runbook or ADRs where the rationale or operating procedure changed. Explain why unchanged guidance still applies when relevant.
- [ ] Check tenant scope, sensitive fields, migration order and rollback risks.

## Verification

Which failure could this change introduce, and which check would catch it? If a TLA+ model or Lean proof applies, explain how the change affects its assumptions.

List the commands run, evidence from negative cases and any unverified risks. Use synthetic data only.

## Product acceptance

Follow [product acceptance](https://github.com/GeekEast/nestjs-101/blob/main/docs/engineering/conventions.md#product-feature-acceptance). Use synthetic data, omit credentials and explain any skipped stage. Keep acceptance separate from permission to merge.

| Stage | Revision, journey and result |
|---|---|
| Local | Happy path and failure or isolation case |
| Private Preview | Head, verified journey and user decision |
| Dev | Pending merge and release verification |

<!-- For visible changes follow docs/runbooks/pr-demos.md before requesting acceptance. Keep one managed Demo section or report the blocker. -->
