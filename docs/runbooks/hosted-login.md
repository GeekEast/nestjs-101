# Hosted login rehearsal

Use synthetic members only. Local password sessions and JWT exercises remain the default. Private PR previews must never receive an issuer or a client secret. The local [OIDC integration test](../../test/oidc.test.ts) uses an ephemeral loopback issuer, signing key and separate database. Run it after starting PostgreSQL with `pnpm exec tsc -b test` and `pnpm exec node --test test/dist/oidc.test.js`.

## Prepare a development client

Use a dedicated Auth0 Development tenant and a Regular Web Application. Select RS256 and client secret POST authentication. Allow the authorization code grant. No Management API scopes, API audience, refresh tokens or wildcard callbacks are needed. Use an isolated synthetic database user. Disable unnecessary connections for this application.

For a local rehearsal set the exact allowed callback to `http://127.0.0.1:5173/api/auth/oidc/callback`. Use the same loopback host throughout. Set the following variables only in the API process. Never place them in Web, a Vite variable, an image, a committed manifest or a PR comment.

| Variable | Value |
| --- | --- |
| CAREFLOW_OIDC_ISSUER | HTTPS Auth0 tenant origin with trailing slash |
| CAREFLOW_OIDC_CLIENT_ID | Regular Web Application identifier |
| CAREFLOW_OIDC_CLIENT_SECRET | Confidential client credential |
| CAREFLOW_OIDC_ORIGIN | Web origin without trailing slash, locally `http://127.0.0.1:5173` |

Before switching on hosted login, create a synthetic patient using the local care lab. An operator must verify the matching clinic member ID and Auth0 user ID independently. In a private database session, bind parameters for the issuer, subject, clinic and member ID to the following statement. Never guess a member from a matching display name.

```sql
INSERT INTO oidc_members (issuer, subject, clinic, member_id)
SELECT $1, $2, clinic, id FROM members
WHERE clinic=$3 AND id=$4 AND role='patient';
```

Require exactly one row. Start the care API with the private variables and the Web dev server without them. Open the patient portal, choose the bound clinic and select **Continue with Auth0**. Expect the same patient after refresh. Check logout, a different clinic, a different portal and a revoked mapping. A denied callback consumes its challenge. Start again from the portal. Inspect only status codes and request IDs. Do not retain a HAR, authorization URL, code, ID token or session cookie.

## Activate hosted login in private Dev

Release the API and Web with the feature off first. Verify migration 23 and the runtime grants. Provision separate synthetic Auth0 users for each intended portal. Repeat the binding above for an approved clinician using the verified practitioner ID and role `practitioner`. Do not grant access to other clinics implicitly. Resolve portal origins privately with `pnpm dev:links`. Allow exact HTTPS callback URLs ending in `/api/auth/oidc/callback` for the patient and clinician hosts. The patient origin supplies the configured tailnet suffix. The clinician uses its sibling hostname. Only enable a portal whose gateway binds the correct selector. The current Dev gateway does not provision a separate Support host. Local and Preview still exercise Support. Do not enable a default-password fallback in hosted mode.

Use the existing Dev API entry in Secrets Manager. Preserve all unrelated fields, stage the four settings as one version and promote only if the original version is still current. Drain old API replicas, invalidate previous sessions and pending logins, refresh the API ExternalSecret and verify the synced fields before admitting new traffic. Confirm all replicas see the updated configuration. Verify the session endpoint on each portal. A 401 with `X-CareFlow-Sign-In: oidc` selects hosted login. Password exchange, bearer authentication and local self-registration are disabled in this mode. To roll back, drain traffic, revoke sessions, restore the prior API secret version after checking for intervening changes, refresh the API ExternalSecret and restart the prior mode. Keep mappings private. A provider outage prevents new hosted sessions. Existing sessions can continue until expiry or revocation.
