# Verify the private Dev portals

Use [ADR 0065](../decisions/0065-dev-portal-tests.md) for routine business checks. Keep the real Google journey in [hosted login](hosted-login.md#patient-self-service). Neither check replaces the other.

## Run

Use a trusted checkout, the provisioned Windows user, Tailscale and the repository's Playwright Chromium. Keep debug logging, browser tracing and recording off during authentication. Do not use a personal browser profile, a CI runner or code from an untrusted branch.

```sh
pnpm dev:release
pnpm dev:doctor --env dev
pnpm dev:smoke
pnpm dev:login all
```

The last command opens three isolated Chromium windows. Replace `all` with `patient`, `clinician` or `support` to open one. For an authorized manager session, use `pnpm dev:login manager` separately. This opens Support as the North manager. Choose **Team access** from the account menu. Closing the windows ends the local process. Sign out to revoke a session early. The normal fifteen-minute expiry applies. Run the command again for fresh sessions.

The headless smoke command uses four independent contexts. It exits nonzero on a missing identity or failed check, reports the stage and continues with remaining roles. It verifies the normal login button before starting the dedicated client, the expected member ID and role, the real landing page and a successful business read after reload.

| Portal | Read | Clinic checks |
| --- | --- | --- |
| Patient | Booking and available slots | Reject a South request using a North session. Switch North to South and back, reloading each time. |
| Clinician | Schedule and availability | Reject reading or switching into South. Stay in North. |
| Support · reception | Today’s queue | Deny the practice report and team directory, hide the menu and return a direct Team access link to the queue. Deny South. |
| Support · manager | Today’s queue, practice report and Team access | Require a protected North manager, verify Members, Roles and Changes, and deny South. |

All four identities query their North inbox with no filters and a page size of one. The smoke test checks the page and counters, including empty boards, and rejects data outside the role. It never marks an entry read. Only a 404 on search permits a read of the previous board endpoint. The command reports that fallback so the operator can repeat the paged check after API rollout. It never logs inbox or report contents.

Each successful smoke journey signs out and checks that restoring the session returns 401. Switching writes normal workspace audit events. The command does not book visits, send messages, change records or initiate payments. A failed run can leave an expiring server session. Never publish screenshots of hosted login, callback URLs, tokens or identity values.

## Provision once

1. Follow [Auth0's dedicated test application guidance](https://support.auth0.com/center/s/article/E2E-test-flow). In the same Development tenant create an isolated Regular Web Application with RS256, confidential client secret POST and authorization code only. Copy exactly the three private Dev callbacks from the primary application. Disable the tenant's automatically assigned connections on the **new** application. Check the original client is unchanged.
2. Create `CareFlow-Dev-E2E` as a dedicated Auth0 database connection with signup disabled, enabled only for this client. Create the three unlinked synthetic users named `e2e-<portal>@example.invalid` with distinct long random passwords. Do not send email. Verify each user ID against that connection. No Management API grant is needed at runtime.
3. Generate four distinct lowercase UUIDs. Prepare a private activation object with `client`, `secret`, three raw verified Auth0 subject fields `patient`, `clinician`, `support` and four member fields `patient_north`, `patient_south`, `clinician_north`, `support_north`. Keep a separate encrypted operator copy. Do not put user passwords in this object.
4. Under the current user's `%LOCALAPPDATA%\CareFlow\dev-portal-tests` protect one JSON object per portal as `<portal>.dpapi`. Supply the tenant `issuer` with trailing slash, private Patient `origin` without trailing slash, E2E `client`, `email`, `password`, `north` member UUID and patient-only `south` member UUID. Use PowerShell `ConvertFrom-SecureString` with current-user protection and ASCII output. Never put plaintext into arguments, history or temporary files. Restrict the workstation account to trusted code.

## Activate after approval

- Verify the promoted API revision and three private origins. The optional configuration is off by default. Do not use it in production, Preview or a developer server. The OIDC integration suite uses a local loopback issuer and isolated databases.
- In one Dev migration-owner transaction, invoke [createDevFixtures](../../scripts/platform/dev-fixtures.mjs) with the transaction, the exact configured issuer and the private activation object. Check four new members and bindings, one patient record owner and two sharing flags set to false. Roll back on any mismatch. This is an insert-only first install. On a retry verify existing rows independently and never replace a conflicting identity. Keep runtime privileges unchanged.
- Add only `CAREFLOW_DEV_E2E` as a JSON **string** to the existing private Dev API secret, preserving unrelated fields. Compare the current secret version before promotion. Follow the [API secret rollout procedure](hosted-login.md#activate-hosted-login-in-private-dev) to resync and restart API replicas. No clinician, support or patient password goes to the API. Do not change the normal Google or signup flags.
- Run the checks above after all replicas are ready. Verify an ordinary patient start still pins Google and a non-test subject cannot sign in through the E2E client. Keep the default portal UI unchanged.

## Add a North manager to an existing installation

[ADR 0069](../decisions/0069-dev-manager-tests.md) adds a privileged identity separately. The original three identities still work without it, but the complete smoke test requires all four.

1. Verify the deployed API supports the optional pair. Confirm the closed database connection is still exclusive to the dedicated Dev application. Create a new synthetic `e2e-manager@example.invalid` there with a distinct random password and verification email disabled. Verify the tenant, connection, single identity and returned subject. Stop on an existing or linked identity.
2. Protect `manager.dpapi` like the other credentials. Use a fresh North UUID and no South field. Preserve the existing encrypted activation backup. Add only `manager` (verified subject) and `manager_north` (new UUID) to a separate encrypted activation copy. Validate the complete object with `devE2e`. No test password belongs in the activation setting.
3. Verify all original bindings. In a migration-owner transaction call [createDevManager](../../scripts/platform/dev-fixtures.mjs) with the exact issuer and validated object. Verify only one new active North manager and its dedicated binding. Roll back any discrepancy. Never replace an existing account on retry. Wait for the projection checkpoint.
4. Extend only the existing `CAREFLOW_DEV_E2E` string in the Dev API secret. Preserve other values and promote only if the source version is still current. Refresh replicas, confirm the exact setting and rerun `pnpm dev:smoke`. Manager actions can change access and simulated billing. Keep verification read-only apart from session and workspace events.
5. For manager-only revocation, block just the dedicated manager identity, suspend its exact membership and revoke its sessions in a reviewed owner transaction. Verify projection convergence, remove the two manager settings together and refresh replicas. Confirm denial without disabling the other three identities.

## Add a second North clinician for handover

Follow [ADR 0074](../decisions/0074-dev-clinician-cover.md) after deploying the compatible API. The four-identity smoke command and `dev:login all` keep their previous scope. Never reuse the first clinician's login.

1. Check that the closed connection is exclusive to the Dev test application. Create only `e2e-peer@example.invalid` there. Generate a separate random password, disable verification email and verify one unlinked identity on the expected connection. Stop on a collision.
2. Protect `peer.dpapi` with the same Windows account and fields as the first clinician, using the new email, password and a new North member UUID. Keep the password out of the activation configuration. Validate a copy of the existing configuration with only `peer` (verified subject) and `peer_north` (fresh UUID) added. Use `devE2e` before any database writes.
3. Verify the existing bindings. Run [createDevPeer](../../scripts/platform/dev-fixtures.mjs) inside a migration-owner transaction on the Dev database. Verify a single new active North practitioner, handle `e2e_peer`, and the exact issuer and reserved binding. Roll back on conflict. Wait for projection convergence.
4. Extend only the `CAREFLOW_DEV_E2E` string using the existing [secret rollout procedure](hosted-login.md#activate-hosted-login-in-private-dev). Preserve the source version and other fields, refresh API replicas and confirm the effective configuration. Run `pnpm dev:smoke --with-peer` for all five isolated sessions. A missing peer is a failure in this mode.
5. For [clinical handover](product-acceptance.md#clinical-safety-net) use `pnpm dev:login clinician` and `pnpm dev:login peer` in separate contexts. Use the synthetic patient and manager sessions for the same North visit. The smoke command only checks access. Run the business journey separately.
6. To revoke only this identity, block the dedicated peer in Auth0, suspend that exact member and revoke its sessions in a reviewed transaction. Remove both optional keys, refresh the API, verify lost access and rerun the four-identity smoke test. Preserve the other identities and audit history.

## Diagnose and revoke

- **Encrypted Windows credential** — check the Windows profile and provisioned filenames. A different user needs separate provisioning.
- **Anonymous portal or Dev E2E configuration** — check private connectivity, deployed revision and configuration on every API replica. A 403 at E2E start is expected before activation.
- **Hosted sign-in** — check the exact application, provider connection and callbacks. Stop on a challenge or changed origin. Do not retry credentials in a loop.
- **Membership or data** — check mapping, role, clinic and workload health. Do not grant a wider role to make the test pass.
- To revoke, disable the dedicated client connection, invalidate only the fixture sessions and remove their exact bindings in a reviewed owner transaction. Remove the optional API setting, refresh replicas and verify new starts return 403 and old sessions return 401. Keep existing users, primary connections and audit history intact. Revoke or rotate compromised test credentials independently.
