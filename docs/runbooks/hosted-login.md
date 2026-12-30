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

Require exactly one row. Start the care API with the private variables and the Web dev server without them. Open the patient portal and select **Continue with Auth0** with the Google option unset. Expect the same patient after refresh. Check logout, a different clinic, a different portal and a revoked mapping. A denied callback consumes its challenge. Start again from the portal. Inspect only status codes and request IDs. Do not retain a HAR, authorization URL, code, ID token or session cookie.

## Activate hosted login in private Dev

Release the API and Web with the feature off first. Verify migration 23 and the runtime grants. Provision separate synthetic Auth0 users for each intended portal. Repeat the binding above for an approved clinician using the verified practitioner ID and role `practitioner`. Do not grant access to other clinics implicitly. Resolve portal origins privately with `pnpm dev:links`. Allow one exact HTTPS callback ending in `/api/auth/oidc/callback` per Patient, Clinician and Support host. The API derives both staff hosts from the validated Patient origin and checks the portal, request origin and host before redirecting. For Support bind a separate synthetic staff identity to the approved `receptionist` member of one clinic. Check that the same identity is refused in other clinics and cannot access manager functions. Never reuse a practitioner identity. Do not enable a default-password fallback in hosted mode.

Use the existing Dev API entry in Secrets Manager. Preserve all unrelated fields, stage the four settings as one version and promote only if the original version is still current. Drain old API replicas, invalidate previous sessions and pending logins, refresh the API ExternalSecret and verify the synced fields before admitting new traffic. Confirm all replicas see the updated configuration. Verify the session endpoint on each portal. A 401 with `X-CareFlow-Sign-In: oidc` selects hosted login. Password exchange, bearer authentication and local self-registration are disabled in this mode. To roll back, drain traffic, revoke sessions, restore the prior API secret version after checking for intervening changes, refresh the API ExternalSecret and restart the prior mode. Keep mappings private. A provider outage prevents new hosted sessions. Existing sessions can continue until expiry or revocation.

Use the [Dev portal test procedure](dev-portals.md) for synthetic regression tests. Only the dedicated client may use its isolated fixture bindings.

## Patient self-service

1. Apply the migrations through 26 with the normal runtime grants. [Clinic-free onboarding](../decisions/0064-clinic-free-sign-in.md) uses `prepare_patient` and `open_patient_membership` with execution restricted to the owner and runtime. Keep the API role read-only on `oidc_members`. Verify that only the migration owner and runtime have execution rights to `enroll_patient(text,text,text,text)`. Deploy both API and Web before opting in. With both flags absent, the existing mapped-only flow stays active.
2. In Auth0 enable the [Google social connection](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers/google) on the dedicated Development application. Keep its database connection and exact CareFlow callback allowlist. The Google redirect belongs to Auth0. Use [developer keys](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers/devkeys) only for synthetic rehearsal. They have SSO, branding and logout limitations. Use a dedicated OAuth client before production.
3. Set `CAREFLOW_OIDC_GOOGLE=true` to require Google for patients and `CAREFLOW_OIDC_PATIENT_SIGNUP=true` to enable first enrollment. Existing Dev installations with Google enabled switch from a shortcut to a requirement when the new API rolls out. Verify a synthetic Google binding before this release. Keep the database connection enabled for staff. Only unlinked Auth0 identities are supported. Leave both flags out of Preview.
4. Test a synthetic Google identity at the patient portal. Confirm a fictional display name within five minutes. Verify that no patient membership exists yet. Choose a service and confirm the provider to create the first membership. Reload, sign out and sign back in. Expect one profile and no second setup. A different clinic URL or staff portal must deny access. Confirming care at another clinic creates a fresh binding with record sharing off. Confirm a password-only patient cannot sign in or restore an old session. Check that the clinician can still sign in. After a lost response, sign in again before retrying. Keep names, callback parameters, cookies and provider identifiers out of evidence.
5. To stop new enrollment, clear the signup flag and refresh all replicas. To return to general hosted login, clear the Google flag only after approving restored password access for existing patient mappings. Older API versions also permit those identities. Revoke affected sessions before reverting. Disabling the shared database connection locks staff out. Never delete existing mappings or infer record ownership from email.
