# Manage staff access one clinic at a time

Status · Accepted

## Context

A verified identity can hold different memberships in North and South. Managers need to delegate reception work and stop a departing staff member from signing in. Neither a shared display name nor a manager's browser establishes a link to a hosted identity.

## Decision

Put Team access in the Support account menu. Require an active manager membership in the selected clinic and a Support cookie. In [enforcing environments](0067-dev-authorization.md), also check the existing organization manager relation. Keep the role definitions in reviewed code.

- An invitation creates an inactive membership. A trusted operator verifies the clinic, invitation ID, role, issuer and subject before binding and activating it in one transaction. No email, password, global directory search or management API for provider bindings.
- Managers may change Reception to Manager and back. They cannot edit themselves, patients, dedicated automation identities or another clinic. Clinical credentials need separate verification. A Support role change cannot turn someone into a clinician.
- Suspend immediately and revoke sessions. Hide the clinician's openings and reject bookings by saved slot ID. Keep visits intact and show outstanding work. Permanent removal requires suspension and no current or upcoming visits. Keep historical attribution. Withdrawal cancels an unactivated invitation.
- Serialize changes within a clinic, recheck the operator after acquiring the lock, reject stale revisions and audit committed changes. Membership changes also invalidate earlier lab tokens, including after restoration. The existing projection omits inactive memberships. SQL denies immediately while SpiceDB catches up.

## Consequences

A manager can stop access without an identity-provider change. Reinstatement requires another sign-in. An unverified invite remains pending until withdrawn or bound. The initial manager still requires a trusted operator. An active role identifies the clinic grant. Actual sign-in also requires a valid credential, and clinical actions require patient assignment and current consent where applicable.

## Revisit

Before real staff onboarding, address directory verification, invitations that expire, reassignment of outstanding consultations and administrator accountability across organizations. Add new roles only when a named operation cannot be represented by an existing preset.
