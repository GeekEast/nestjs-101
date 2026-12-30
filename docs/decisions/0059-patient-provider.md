# Require Google for patients when the hosted Google option is enabled

Status · Accepted

## Context

[ADR 0057](0057-patient-onboarding.md) introduced Google as an optional shortcut. Patients could also use a password through the shared Auth0 application. Disabling its database connection would lock out staff. Hiding a button alone would leave direct API callers and existing sessions unaffected.

## Decision

Amend only the provider choice in ADR 0057. With `CAREFLOW_OIDC_GOOGLE=true`, offer patients one Google button and always request that connection on the server. Keep the selected clinic, enrollment setting and revocable session. Leave staff, local and Preview sign-in unchanged.

The dedicated Development tenant uses unlinked identities. For [IAM-010](../domain/business-rules.md), require the verified Auth0 subject to have the Google provider prefix and a nonempty identifier at callback, enrollment and session restore. Never infer a record link from a matching email.

## Consequences

The API rollout immediately enforces this policy in Dev. Verify a synthetic Google binding first. Password-only patients lose access while their records and bindings remain intact. Rolling back the API can restore password access. Follow the [activation and rollback checks](../runbooks/hosted-login.md#patient-self-service) and [replica tests](../../test/oidc.test.ts).

[ADR 0065](0065-dev-portal-tests.md) scopes automated Dev tests to an isolated client and pre-bound synthetic members. The ordinary Google-only flow and enrollment requirements remain in effect.

## Revisit

Before linking accounts or changing providers, require evidence of the actual connection at sign-in. The [Auth0 user ID](https://auth0.com/docs/manage-users/user-accounts/identify-users) identifies a principal and cannot establish the most recent login method of a linked identity.
