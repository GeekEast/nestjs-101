# Advertise two private ICE paths for Dev speech

Status · Accepted

## Context

[The original media pool](0038-media-pool.md) advertised a single tailnet endpoint. [The Dev subscriber](0041-dev-speech.md) runs inside the cluster. Room creation and internal WebSocket signalling worked, but a synthetic subscriber timed out after 30 seconds. The only advertised candidate address belonged to the tailnet proxy. An unrestricted local network can hide this failure when the media server initiates connectivity checks.

## Decision

Keep one server. Advertise the verified proxy as `node_ip` and append the node's private address with `advertise_internal_ip` only on the active Dev deployment. Browsers reach the proxy. The subscriber can initiate ICE directly to the node through the existing cluster group rules on UDP 7882 or TCP 7881. Keep public address discovery disabled.

## Consequences

Authenticated room participants can see private candidate addresses. Limit this to the owner's private lab. No new ingress, public routing or wider outbound port range is needed. Verify [both paths](../runbooks/media.md) after a drain. Reverting the chart restores proxy-only connectivity and leaves clinicians with manual notes.

## Revisit

Review candidate visibility and routing before adding external participants, more media nodes or hosted media.
