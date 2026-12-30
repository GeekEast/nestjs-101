# Isolate automated Dev sign-in from personal identities

Status · Accepted

[ADR 0069](0069-dev-manager-tests.md) extends the original three test identities with an optional, separately verified North manager.

## Context

A browser session expires in fifteen minutes. A Google account selector or a second factor can stall business regression tests. Reusing a personal profile across three portals also couples their hosted login transactions. We need ordinary [Google-only patient access](0059-patient-provider.md) and [workplace authorization](0064-clinic-free-sign-in.md) to remain independently testable.

## Decision

Use a second confidential Auth0 application in the Dev tenant. Enable a single closed database connection on that application only. Keep password grants, public signup, refresh tokens and management scopes off. A trusted operator provisions three unlinked synthetic subjects. Their four new membership IDs are explicit and distinct. No staff identity can manage refunds.

The private Dev API opts in using a separate configuration. The unscoped OIDC start operation accepts `connection=dev-e2e` only when configured. It marks the random state before storing its browser-bound digest. The one-use callback verifies the same client, issuer, audience, nonce and PKCE flow. A query parameter cannot grant a session. Only the verified subject for that portal can resolve to its reserved `dev-e2e:<client>:<subject>` binding key. Ordinary callbacks reject that namespace. This is a local lookup key. The upstream subject is unchanged.

Require the exact active mapping, role, clinic and member ID at entry, restoration and switching. The patient has two existing profiles with sharing initially off. Clinician and reception each have one North membership. There is no E2E enrollment, new membership creation or generic password fallback. Keep interactive patient sign-in on Google and normal staff access on the primary application.

## Consequences

The [operator procedure](../runbooks/dev-portals.md) adds a single opt-in configuration and no schema change. Removing it invalidates automated sessions on refreshed replicas. Disabling a credential at Auth0 stops new logins but does not remove an existing application session. Revoke the mapping for immediate loss of access. A test account still exercises its normal business permissions within Dev. Use synthetic data and protect the runner as a trusted operator.

The smoke test covers Dev delivery and membership boundaries. Google account choice, consent and recovery need separate acceptance. No production, Preview or GitHub runner receives these credentials.

## Revisit

Reconsider the operator and credential boundary before adding unattended private runners, linked provider accounts or other environments.
