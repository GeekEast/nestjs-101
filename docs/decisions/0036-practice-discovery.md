# Keep the patient search origin on the device

Status · Accepted

## Context

Patients need a quick way to compare practices in [hybrid booking](0035-hybrid-booking.md). One postcode can describe several suburbs. The existing catalogue already enumerates the organization's active sites. The lab has three fictional practices in Sydney across two organizations.

## Decision

Fetch scheduling hints when the patient opens the picker. One SQL read returns practice coordinates, the next compatible opening and the patient's last completed visit per active site. Scope the query to the verified organization and selected service, with an optional practitioner for openings. Exclude occupied times before aggregation. A practice without openings remains discoverable. Keep the booking transaction authoritative.

Request location only on a button press. The browser computes approximate great-circle distances from a selected suburb or a one-shot device position. Search terms and the origin stay in memory for the open picker. Never include them in CareFlow requests, telemetry, persistent storage or booking facts. Browser location services have their own privacy settings. Tests use synthetic coordinates.

## Consequences

Apply the additive PracticeDiscovery migration before the API. Leave it in place for rollback. Addresses, quotes and existing visits are unchanged. An older API still supports selection from the catalogue without live hints. Site coordinates are optional. A radius filter excludes unknown distances.

The Web build loads [Australian locality data](../third-party/geonames.md) as a separate hashed asset on demand. No external geocoder runs at search time. The data is approximate, does not validate mailing addresses and cannot predict travel times.

## Revisit

PostGIS would require new images for local and preview PostgreSQL and a decision about disclosing a search origin to the API. Revisit spatial indexes and server-side pagination when clinic directories outgrow a single response. Keep clinician identity scoped to one organization.
