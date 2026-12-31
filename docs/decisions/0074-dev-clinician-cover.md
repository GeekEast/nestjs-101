# Verify clinical cover with a second Dev practitioner

Status · Accepted

## Context

[Item cover](0073-clinical-safety-net.md) requires two active practitioners at one clinic. Two sessions for the same person cannot demonstrate loss of access by the original owner. The first Dev rehearsal needed a person to sign in as a second doctor.

## Decision

Extend [isolated Dev sign-in](0065-dev-portal-tests.md) with an optional synthetic North practitioner. The verified subject selects the binding on the existing Clinician callback. Require both `peer` and `peer_north`, distinct from every other subject and member. Reject an extra South mapping. Keep normal hosted login unchanged.

Use a separate Windows credential and browser context. Neither a second portal, a shared password nor a new staff role is needed. The [manager](0069-dev-manager-tests.md) offers cover through the normal workflow. A pending offer gives the candidate no clinical detail.

## Consequences

Deploy the compatible API first. Follow the [operator procedure](../runbooks/dev-portals.md#add-a-second-north-clinician-for-handover) to provision, verify and independently revoke the extra identity. The existing four sessions remain available without it. The extended smoke test fails if the peer is unavailable. Check the actual transfer, return and final loss of access separately using synthetic work.

## Revisit

Revisit this boundary if cover spans clinics or the tests move to a shared runner.
