# Visit files in the Inbox

Use fictional data only. [ADR 0081](../decisions/0081-clinical-files.md) defines the access and expiry rules. Keep the scanner on loopback. The optional container can use up to 4 GiB and needs network access for virus definition updates.

## Start and verify

Run from the repository root with Docker running and workspace dependencies installed.

```powershell
pnpm run setup
pnpm notifications:infra
docker compose --profile files up -d --wait clamav
pnpm test:files
```

Wait for the scanner health check. Inspect `docker compose --profile files logs --tail 30 clamav` if startup stalls. Check available memory and definition updates. The [real integration exercise](../../test/clinical-files.e2e.ts) uses a disposable database and unique task queue. It sends a standard antivirus test marker directly to the scanner in memory. It checks PDF, JPEG and PNG downloads, a malformed PDF and recovery after a worker restart. [Database tests](../../test/clinical-files.test.ts) inject rejected, offline and late verdicts and exercise conflicting decisions. Run them with `pnpm test:db`.

Start the API in one PowerShell terminal.

```powershell
$env:CAREFLOW_FILES = 'local'
pnpm lab:patient
```

After migration, start the local pollers in a second terminal. The lab command runs both queues in one process. Stop older workers on this local queue first.

```powershell
$env:CAREFLOW_FILES = 'local'
pnpm notifications:worker
```

Run `pnpm dev:web` in a third terminal. The capability requires the care lab, a loopback database and an explicit opt-in. Leave the local flag off in shared environments.

## Exercise the decision

1. Complete a [visit](product-acceptance.md) with a synthetic patient and clinician. Keep each session open. In the patient Inbox choose **Visit files**, select the completed visit and upload one synthetic PDF or image up to 768 KiB.
2. During **Checking file**, neither actor can download. After checks pass, the patient sees **Awaiting review**. In the clinician Inbox open **Visit files**, download and inspect the file, then confirm **Share with patient**.
3. Download as the patient and compare the bytes. Withdraw the submission. Refresh both sessions and confirm neither can download again. Delete your own downloaded copies.
4. Repeat from the clinician portal. Confirm the patient sees nothing before release. Try rejecting a separate upload. Reception and managers have no file controls or API access. Check both narrow and wide layouts with [the portal tests](../../apps/web/test/visit-files.spec.mjs).
5. Stop only the local scanner with `docker compose --profile files stop clamav`. Upload another sample. The file stays unavailable and is rejected after three failed attempts. Restart the scanner and submit a fresh sample. Stopping the worker instead leaves submissions quarantined. Restart it to resume scans and expiry cleanup.

Inspect one synthetic file with a bound UUID in the local database. Avoid selecting the bytes.

```sql
SELECT f.state, f.content IS NULL AS removed, a.action, a.actor_id, a.reason
FROM clinical_files f JOIN audit a ON a.clinic = f.clinic AND a.target = f.id
WHERE f.id = $1 ORDER BY a.seq;
```

## Finish the local lab

Withdraw remaining test files. Confirm the online bytes are gone, then stop the three processes. Clear the flag in both terminals with `Remove-Item Env:CAREFLOW_FILES`. Stop only the optional scanner with `docker compose --profile files stop clamav`. Keep the migration and history. If the worker was unavailable, restart it with the flag until cleanup completes.

## Private Dev

Use only [dedicated synthetic identities](dev-portals.md). This release goes straight from local verification to private Dev. Skip shared PR Preview. No change to its networking or scanner configuration is needed.

### Bootstrap once

1. In the existing private Dev database, have the operator create the [dedicated login](../../infra/workflows/files.sql). Use verified TLS and supply a generated hex password privately on stdin. Check that the role is absent before creating it. Never print SQL containing credentials.
2. Add only `FILES_DATABASE_URL` to the current JSON in `/careflow/dev/temporal`, preserving every other field. Use the careflow database on the private Sydney RDS endpoint, user `careflow_files`, port 5432, `sslmode=verify-full` and `sslrootcert=/trust/global-bundle.pem`. Check the current version before writing and compare the other fields in memory after writing. Do not include the connection string in Git, Helm or logs.
3. The private workflow application reconciles the [single-property binding](../../infra/workflows/templates/identity.yaml) and permits only TCP 7443 to Temporal from the file pod. Confirm the new Secret is ready without printing its value. The pre-sync migration installs the two owner functions and grants execute to the login only for file-enabled Dev. The restricted role must have no direct application table privileges.

4. Refresh the [release observer and collector](release-rehearsal.md) from the reviewed release image. Their existing namespace Roles need read access to the named file Deployment. Verify the rendered access diff and both rollouts. A required file worker must participate in admission and release history. Prior API pins without the deployment annotation remain compatible.

### Verify and recover

1. Follow [API delivery](dev-delivery.md) through migration 35. Verify `pnpm dev:release` includes both API replicas and one `careflow-files` replica on the same image digest. Confirm the old notification-queue sweep ends and the new `careflow-files-v1-careflow-dev-files` workflow advances. No other process should poll `careflow-dev-files`.
2. Check the scanner with `kubectl -n careflow exec deploy/careflow-files -c clamav -- sh -ec 'echo VERSION | nc -w 2 127.0.0.1 13310'` in the verified Dev context. Expect definitions within seven days. Readiness requires current definitions and a recent successful sweep. The updater fetches definitions at startup and checks six times daily. No visit data goes to the signature service.
3. Repeat both directions, rejection, withdrawal and denial using the [exercise](#exercise-the-decision). Inspect only the audit rows and removal flags for this exercise. Verify no scanner or signature volume remains in API pods. Compare node counts after placement settles. With the empty-only policy a node must be empty for ten minutes. Review unrelated pods and availability budgets before any separately authorized relocation.
4. During an outage, confirm unscanned uploads stay unavailable. Restore worker SQL permissions, Temporal connectivity or signature updates as needed. Recreate can briefly pause processing. Never override a verdict. On recovery, pending claims can resume after 30 seconds. Check expiry cleanup and recorded attempts.
5. To roll back, restore the previous reviewed API pin. Keep the additive functions, migration history, credential and workflow platform resources intact. Verify the old local scanners and shared-queue sweep resume. If pruning is disabled, retire the dedicated Deployment through the approved GitOps cleanup procedure and verify its queue no longer has pollers. Do not drop an active file table.
