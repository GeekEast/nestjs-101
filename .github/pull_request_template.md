## Intent and trade-offs

Which user-visible behavior or engineering decision changes? What can fail, and how do we recover?

## Context review

- [ ] Identify the affected bounded context and invariant IDs. Explain any intentional behavior change.
- [ ] For a milestone change, review the [roadmap](https://github.com/GeekEast/nestjs-101/blob/main/docs/product/roadmap.md), its evidence and the status of related decisions.
- [ ] Review generated changes, including message compatibility and the tests behind each rule.
- [ ] Update the glossary, ontology, conventions, runbook or ADRs where the rationale or operating procedure changed. Explain why unchanged guidance still applies when relevant.
- [ ] Check tenant scope, sensitive fields, migration order and rollback risks.

## Verification

Which failure could this change introduce, and which check would catch it? If a TLA+ model or Lean proof applies, explain how the change affects its assumptions.

List the commands run, evidence from negative cases and any unverified risks. Use synthetic data only.

## Product acceptance

For product changes, record the revision, journey and sanitized result at each stage. Explain any inapplicable stage. Leave post-merge items pending until verified.

<!-- For visible results follow docs/runbooks/pr-demos.md after the Preview smoke test. Codex uses Capture and Claude Code uses Agent Screenplay. Refresh one Demo section with the recorded SHA, or report a blocker. -->

- [ ] Local happy path and negative case verified. CI and kind passed.
- [ ] Current PR head smoke-tested and accepted by the user in private preview or supervised local review for untrusted code.
- [ ] Code review complete and required checks green.
- [ ] After merge, verify affected Dev revisions, health and the same user journey.
- [ ] User confirmed the feature in Dev.
