# Keep one verified workspace per portal

Status · Accepted

## Context

Following a document link within Patient or Clinician restarted React and session
restoration. A slow response briefly showed guest content. Support kept an in-memory
section that could not be bookmarked. Browser focus, unlike moving between sections,
can mean another tab has changed the session.

## Decision

- React Router owns navigation within the current portal. Keep the existing paths
  and clinic and view parameters, including direct entry, reload and browser history.
  A week or booking step may replace the current entry. Keep identities, charts and
  drafts out of history. Crossing portals still loads a new document and API client.
- Mount the workspace once after positive verification. Keep navigation in place
  during a session check, block interaction and shield protected content including
  dialogs. An initial check has a neutral loading screen. Recheck on visibility,
  restored browser pages, session signals, expiry and rejected requests.
- Key the workspace by portal, clinic, role and member. Changing identity, signing
  out or failing verification discards the tree, drafts and query client. Keep a
  clinician's unfinished chart on cancelled navigation. Do not block session loss.
- Use one in-memory TanStack Query client per verified workspace. Refresh stale
  notification, visit list and Support reads in the background. Identify each
  request by its resource and arguments. Evict inactive entries after one minute,
  and discard Support searches and patient details as soon as unused. No persisted
  cache, global store or automatic write retries. Revalidate schedules, quotes,
  versions, permissions and payment status through the existing API.

## Consequences

Users can return to a list while it refreshes. Its contents can lag a concurrent
change. Cached rows never authorize a command. Router-aware links and explicit
invalidation add work to new views. Document navigation remains appropriate for
the public directory, [hosted sign-in](0055-request-reliability.md) and hosted checkout. A document per section would avoid
in-memory invalidation but recreate the original flash. A shared, persistent
cross-portal cache would weaken the [session boundary](0023-portal-sessions.md).

Run the [navigation checks](../runbooks/web-delivery.md#returning-to-a-portal)
for a new destination. The browser suite also holds responses across an actor
change and checks cancelled navigation with an unsaved chart.

## Revisit

Revisit cache lifetimes and isolation before adding offline access, delegated sessions or a shared shell spanning portal identities.
