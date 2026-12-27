# Keep video transport independent of the clinical visit

Status · Accepted

## Context

[Hybrid bookings](0035-hybrid-booking.md) freeze the consultation mode. A patient may need to reconnect during a 30-minute visit. A browser session lasts 15 minutes. An interrupted call must never issue an invoice, grant a different patient access or force the clinician to finish a chart.

## Decision

Use self-hosted LiveKit for the [local video lab](../runbooks/video.md). Keep one Nest application, one Web application and a separate media process. Media flows directly between each browser and the LiveKit selective forwarding unit. No recording, transcription, PSTN, Redis or external webhook is required.

```mermaid
sequenceDiagram
    participant D as Clinician
    participant A as CareFlow API
    participant P as Patient
    participant L as LiveKit
    P->>A: Check in
    D->>A: Call and start the visit
    D->>A: Join video for this arrival
    A->>L: Create a two-person room by opaque ID
    A->>A: Recheck access and record opening
    A-->>D: Endpoint and short-lived grant
    P->>A: Join the open room
    A-->>P: Endpoint and short-lived grant
    D<<->>L: WebRTC
    P<<->>L: WebRTC
    D->>A: End video
    A->>A: Refuse new credentials
    A->>L: Delete room
    D->>A: Save notes and complete separately
```

CareFlow owns the random video identifier and the admission decision (VID-001). Lock the scoped appointment, check its frozen mode, status, arrival and assigned actor. Reserve one ID. Make external calls outside the SQL transaction and recheck before handing out credentials. A concurrent end invalidates admission and a late creation requires a compensating close. Only a signed-in browser in the matching portal can request access. Room identities use the two roles, never names or clinical information.

The [port and adapter](../../apps/api/src/video/conference.ts) isolate server operations. The browser gets its WebSocket origin at join time. Use the same adapter for a future hosted LiveKit project. Configure the API and browser origins independently and keep credentials on the server. Do not add a second provider implementation until a different protocol requires it.

## Consequences

- Apply the additive VideoVisit migration before enabling video. The feature is off by default. Existing visits without video terms, non-video bookings and ordinary sessions keep their previous behavior.
- The client requests a sliding 15-minute portal session after connecting and every four minutes during video. SQL limits renewal to an active room, an unexpired session and at most 90 minutes from login. It cannot restore a revoked session. The media grant allows 60 seconds for initial admission. Its expiry does not disconnect an existing participant.
- End is terminal for this visit. Delete the room explicitly and disable automatic creation. A sweep every 15 seconds also closes sessions for completed visits, after 60 minutes of video, or after a failed close. Cleanup depends on a running API with the original provider configuration. Network failure can delay disconnection. A participant leaving locally does not close the other participant's visit.
- No new billing, chart or booking events. Video state is operational and excluded from replay. Existing scheduling and waiting-room models retain their assumptions. Run the SQL race test and the two-browser media test for this separate boundary.
- A single local server offers no failover. Restrict ports to loopback. The experiment does not prove internet NAT traversal, TURN, regional data residency, cloud revocation or production suitability.

## Revisit

Before a hosted cutover, drain rooms and pending closes on the old endpoint. Verify room recreation controls, token reuse after deletion, data handling, network reachability and costs on an isolated project with synthetic participants. The [LiveKit token documentation](https://docs.livekit.io/frontends/reference/tokens-grants/) describes differences in revocation. A provider that can recreate a deleted room from a cached grant needs an additional admission control before rollout. Repeat the same contract and browser checks before routing new calls. Roll back by draining and restoring the previous configuration. Never repoint live rooms mid-call.
