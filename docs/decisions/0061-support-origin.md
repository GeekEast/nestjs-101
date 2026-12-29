# Use a dedicated private origin for Dev Support

Status · Accepted

## Context

A loopback tunnel can test delivery of the Support bundle. It cannot complete a hosted login bound to an approved HTTPS callback. Patient and Clinician gateways already reject Support sessions. Support now has its own Service and release record.

## Decision

Replace only the Dev loopback restriction in [Support](0054-support-portal.md) and [portal delivery](0060-portal-applications.md). Route `careflow-dev-support` through the existing private Tailscale policy to the Support Service. Derive its exact callback from the validated Patient origin. Require the matching host and origin on sign-in and the same host on return. Use a separate staff identity with an explicit clinic and role mapping. Keep password fallback off. Local and PR routing stays unchanged.

## Consequences

Budget for one more proxy and a certificate whose name appears in public logs. The service remains private. Verify the [callback and staff binding](../runbooks/hosted-login.md), cross-portal rejection, booking and sign-out before retiring the old Web workload. If provisioning fails, retain diagnostic port-forwarding and remove only the new route and callback. Never broaden the callback allowlist to a wildcard.

## Revisit

Reassess the hostname and identity bindings if the staff identity provider changes or a shared staff portal replaces the separate applications.
