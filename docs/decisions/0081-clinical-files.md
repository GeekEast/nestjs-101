# Quarantine visit files until the treating clinician shares them

Status · Accepted

## Context

The [care inbox](0071-continuity.md) already supports text reports. A patient may send an image after a visit and the treating clinician may return a PDF. Each file needs independent access checks, a scan verdict and a deliberate release. This decision covers synthetic exercises on a workstation and in private Dev.

## Decision

Both actors must be active members in the source clinic. Anchor each immutable upload to a completed appointment and check the current actor against that exact pair on every operation. [Task cover](0073-clinical-safety-net.md), record sharing, reception and manager permissions confer no access. Patients see their own submissions and files previously shared with them. Only the original clinician may download a clean file for review, reject it or explicitly share it. Require a recorded download by that clinician before accepting the share. A download event proves the server authorized delivery, never that a person read the contents.

Use a dedicated PostgreSQL table with a nullable byte column. This keeps removal and the audit entry in one transaction. Limit each file to 768 KiB and the pair to ten submissions per visit in a rolling 24 hours, including rejected and withdrawn uploads. Check the extension, media type and envelope at intake. Discard the supplied name. Serve a fixed attachment name through authenticated routes with no caching.

The existing Temporal worker schedules a sweep. PostgreSQL holds claims and deadlines. Send bytes only to the loopback [ClamAV stream scanner](https://docs.clamav.net/manual/Usage/ClamdProtocol.html). After a clean reply, run limited format checks in a short-lived thread using the existing PDF library. Reject detected threats, invalid content and exhausted scanner attempts. An interrupted claim can be retried after 30 seconds. Check the attempt, state and deadline again when saving a verdict. A late reply cannot undo withdrawal. Keep content, names and file IDs out of workflow arguments and results.

| State | Download | Maximum time before access closes |
|---|---|---|
| Quarantined | Nobody | 15 minutes after upload |
| Awaiting review | Treating clinician | 24 hours after checks pass |
| Shared | Original pair | 7 days after release |
| Rejected, withdrawn or expired | Nobody | Closed |

Either the uploader or treating clinician may withdraw. Rejection and withdrawal clear online bytes immediately in the same transaction. Enforce deadlines on access even during downtime. The next working sweep clears expired bytes in batches. Keep metadata and an audit trail of uploads, scan outcomes and retries, authorized downloads, decisions and expiry. Use the reserved nil UUID for background actions. Never send files to notifications, analytics or note generation.

## Private Dev

With persistent workflows and enforced authorization, both API replicas submit through PostgreSQL. One [file worker](../../infra/chart/templates/files.yaml) polls the dedicated `careflow-dev-files` Temporal queue. It uses the same immutable image as the API with a separate entry point. Its single ClamAV sidecar listens on loopback only. There is no scanner Service. A shared TCP scanner would need authenticated transport. A scanner per API replica duplicates signature memory and couples HTTP readiness to scanner startup. Each scanner reserves 1536 MiB and can use 2560 MiB.

Use Recreate for the worker. The brief pause during rollout is acceptable in Dev because the database retains claims, deadlines and quarantined uploads. API reads and withdrawals continue. An unavailable worker delays scanning and expiry cleanup. An unavailable scanner during an active sweep uses bounded retries. A valid verdict can only advance an unexpired claim to review or rejection. The previous sweep on the notification queue exits on a false activity result. A new workflow ID on the files queue prevents pending tasks from being redirected. The existing claim lock and attempt check protect overlap during forward or reverse deployment.

Use the pinned image, a read-only root and a disposable work directory. Only the updater fetches public signatures. Mount no clinic credentials into the scanner. Verify its updater process and loopback response on startup. Check the age of the loaded signatures for each Dev scan. Unknown or older than seven days counts as unavailable. Keep Preview and other environments disabled. Only the API role acts for the visit pair. A separate SQL login can execute two restricted maintenance functions owned by the migration role. It can claim one due upload, expire a bounded batch and complete a matching attempt. It has no direct table grants and cannot share files. The worker mounts only its own database URL, database trust and the workflow client certificate. The Temporal ingress policy allows it to reach the workflow port only.

## Consequences

The [local lab](../runbooks/clinical-files.md) trades database growth and scanner memory for a small, testable lifecycle. Apply the additive migration before starting the worker or API. To roll back, stop new access, finish cleanup and keep the expanded schema. The down migration refuses to discard history. A withdrawn file may remain in an earlier download, an in-flight response, database logs or backups. These time limits define the lab exercise only.

## Revisit

Before expanding beyond synthetic Dev, review scanner isolation, definition freshness, resource limits, storage and backup deletion, access reviews and retention. Scanning and structural checks cannot guarantee safe content. Consider stronger isolation and content disarm with the [upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html). Real documents, clinical retention policy, versioned evidence and AI processing need separate decisions.
