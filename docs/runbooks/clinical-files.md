# Visit files in the local Inbox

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

After migration, start one local worker in a second terminal. Stop older workers on this local queue first.

```powershell
$env:CAREFLOW_FILES = 'local'
pnpm notifications:worker
```

Run `pnpm dev:web` in a third terminal. The capability requires the care lab, a loopback database and an explicit opt-in. Leave it off in shared environments.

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

## Finish

Withdraw remaining test files. Confirm the online bytes are gone, then stop the three processes. Clear the flag in both terminals with `Remove-Item Env:CAREFLOW_FILES`. Stop only the optional scanner with `docker compose --profile files stop clamav`. Keep the migration and history. If the worker was unavailable, restart it with the flag until cleanup completes.
