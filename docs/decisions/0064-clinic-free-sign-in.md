# Sign in once and enter one authorized clinic at a time

Status · Accepted

## Context

Patients know the care they need before they know which organization provides it. Staff can work for several clinics with different responsibilities. The old login selector asked both groups to choose a tenant before authenticating. The [account projection](0062-platform-authorization.md) and [clinic session boundary](0023-portal-sessions.md) let us move that choice after authentication without combining permissions.

## Decision

- In the care portals, start password or hosted authentication without a clinic header. A verified issuer and subject can enter only explicitly bound memberships compatible with that portal. Select the first eligible clinic in stable clinic order. Offer other eligible clinics in the signed-in header. The lab provisions explicit links for the reserved training staff. Independent local credentials with the same handle never merge. Ambiguous matches fail closed.
- A patient with no membership has a short-lived account session. It can read its own minimal profile and the active service catalogues, sign out or confirm a service. It cannot issue a clinical actor. Keep the profile across sign-outs. Consume the one-time proof for [hosted onboarding](0057-patient-onboarding.md) before issuing this restricted session.
- A patient chooses a service, visit type and provider. In-person options include a practice address. Review the clinic, terms and charge before continuing. Recheck the option and quote inside the transaction. Require explicit consent to create a new clinic profile. The first member retains the account ID and credential. Each subsequent member has a separate record with sharing off. Bind a hosted identity only to a freshly created patient. Booking capacity is reserved later through the existing appointment command.
- Switch by presenting the current member ID, destination and browser cookie. Resolve both memberships again in SQL. Rotate only the matching portal session, keep its original expiry and audit the change in the same transaction. Discard prior drafts and resource identifiers. A browser URL, local record link or graph tuple cannot bind an external subject.
- Retain explicit clinic headers for existing scoped clients. A legacy registration cannot take a pending account handle. Roll out the migration and API before the new clients. Update the private Preview cookie allowlist before enabling the new portal builds there.

## Consequences

The first confirmation creates an empty record even if no appointment is booked. The directory shows active services, not guaranteed openings. A multi-clinic patient sees each clinic’s visits and invoices separately. Changing clinics affects other tabs in the same portal. Distinct portal sessions remain independent. Staff with one workplace have no extra prompt.

A user with two unrelated legacy credentials that match exactly needs assisted recovery. We never guess which person owns historical data. Existing hosted record links without a matching binding require an operator review. No automatic retroactive access is granted.

## Revisit

Add an account recovery flow before retiring scoped legacy clients. Consider a preferred workplace and availability across providers when there are more clinics. Revisit persistent platform identities when supporting multiple credential providers per person. Deployment and live graph enforcement remain separate decisions.
