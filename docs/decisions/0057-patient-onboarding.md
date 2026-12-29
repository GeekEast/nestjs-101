# Enroll a patient after verified hosted sign-in

Status · Accepted

## Context

[Hosted login](0055-request-reliability.md) requires an operator-created membership. A new patient should be able to join one clinic without giving the browser an access token or giving the API permission to bind existing staff accounts.

## Decision

Keep the confidential client, authorization code exchange, PKCE and revocable clinic session. An optional patient shortcut requests the fixed Auth0 Google connection. Both sign-in choices use the same issuer, openid scope, callback and verification. Only the verified issuer and subject identify the caller. Never infer ownership from email, profile, display name or provider roles.

With enrollment enabled, a previously unknown subject at the patient portal can confirm a fictional display name at the selected clinic. The callback issues a five-minute setup proof split between a public flow identifier and an HttpOnly cookie. Only a digest reaches PostgreSQL. This proof confers no session access. A different tab, origin, clinic or portal cannot redeem a mismatched proof.

The runtime retains read-only access to identity mappings. A migration-owned function with a fixed search path consumes a matching proof, serializes new enrollment by issuer and subject, then inserts only a new patient and binding. The API rotates the session inside the same transaction. A concurrent loser signs in again. A matching member skips setup. Membership elsewhere, a role mismatch or unknown staff sign-in still fails closed.

## Consequences

Discarded sign-ins leave no patient. Expired proofs are rejected immediately and collected on subsequent setup. Removing a mapping revokes access to that record. It does not ban the identity from creating a new, empty account. Disable an abusive identity at the issuer as well. Separate provider subjects can result in separate profiles. Explicit account linking and staff invitations remain separate decisions.

Run [the activation and rollback checks](../runbooks/hosted-login.md#patient-self-service) and [replica tests](../../test/oidc.test.ts).

## Revisit

Revisit before adding automatic membership across clinics or real patient records.
