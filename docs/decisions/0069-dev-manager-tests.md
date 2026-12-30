# Verify clinic manager access with a separate Dev identity

Status · Accepted

## Context

[Team access](0068-clinic-staff-access.md) requires a clinic manager. A reception-only check can prove denial while the manager path is broken. Promoting the reception fixture would remove that negative control.

## Decision

Extend [ADR 0065](0065-dev-portal-tests.md) with a separately provisioned North manager on the same dedicated Dev client. Keep the existing four memberships. One optional pair of settings pins a distinct verified subject and a fifth membership. Reject incomplete pairs and reused identifiers. Both staff identities use the Support portal and callback. The server resolves the verified subject before checking the exact active membership. No client role selector, new callback, admin portal or automatic enrollment is needed.

Run four fresh browser contexts for smoke verification. Check both outcomes for the same staff directory request. Verify the manager's own protected membership, role guide and history without submitting changes. Require a denied request and no menu entry for reception. Keep explicit interactive manager login separate from opening all three portals.

## Consequences

The manager has real clinic manager powers inside synthetic Dev, including staff changes and simulated refunds. Protect the credential with the current Windows user and keep interactive use deliberate. Neither smoke automation nor the operator provisioning script edits existing staff or processes refunds. The normal patient provider, staff application, production and Preview receive no new credentials.

Deploy compatible API code before adding the new identity. Removing just the pair disables manager access on refreshed API replicas. Follow the [operator procedure](../runbooks/dev-portals.md) to revoke an existing session or resolve provisioning errors.

## Revisit

Review the credential boundary before allowing any unattended runner or multiple operators to use the manager identity.
