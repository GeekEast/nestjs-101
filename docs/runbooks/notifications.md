# Appointment notifications

Use a synthetic patient and a local database for P0-23A through F. Keep the disposable Temporal server local to the exercise. Private Dev uses [persistent workflows and Sandbox reconciliation](durable-workflows.md) from P0-23G and H.

## Run locally

1. Run `pnpm run setup`, `pnpm notifications:infra` and `pnpm migrate`. Compose binds the host ports to loopback. No provider key is needed.
2. In PowerShell set `$env:CAREFLOW_NOTIFICATIONS='local'` and run `pnpm start care --sample-schedule`. In separate shells run `pnpm notifications:worker` and `pnpm dev:web`. Only a loopback PostgreSQL URL enables the lab.
3. Register at `/patient`, book a future appointment and open **Notifications**. The bell refreshes every 15 seconds while visible. Compare the confirmation, changed time and cancellation with [Temporal UI](http://127.0.0.1:8233) and [Mailpit](http://127.0.0.1:8025). Timestamps display in Sydney time. Use Refresh to check immediately.
4. Mark one or all messages read. Turn off email copies, save, then change a booking. In-app changes still appear. Turn reminders off to suppress future reminders in both channels. A stale settings write prompts a reload of the current revision.
5. Stop the worker and API with Ctrl+C. Run `docker compose --profile notifications stop temporal mailpit`. Preserve shared databases and volumes.

Private PRs automatically opt in. Use the same patient journey over Tailscale on the PR host. Only the application exposes the patient's delivery history. Mailpit and Temporal have no preview ingress. Replacing the API Pod discards all three local stores.

## Investigate and practise

| Exercise | Expected evidence |
|---|---|
| Stop the worker, book, then restart it | The booking succeeds. An unaccepted `notification_outbox` row becomes accepted. The current confirmation appears once. |
| Interrupt after signal acceptance | The 30-second lease expires. The next claim can signal again. The prior lease cannot acknowledge its replacement. |
| Move a future visit, then cancel | Old timers cannot reserve an effect after the change commits. An old notification already shown remains part of history. |
| Stop Mailpit before booking | The in-app message appears with email pending. Restore Mailpit and the Activity retries. After an ambiguous send the worker searches by receipt tag and never blindly resends. |
| Book with less than 24 hours left | Skip the day reminder. Only schedule the 15-minute reminder if its deadline is still ahead. A delayed timer can run only within its own window. |

Run `pnpm test:notifications` with Compose running. The SDK downloads its time-skipping server on first use. The test fast-forwards days, retries a failed Activity and replaces a worker. The second test uses the pinned local Temporal and Mailpit services and a disposable SQL database and task queue. CI runs the real-service path. Run `pnpm test:db` for SQL fault injection, `pnpm test` for generated deadline cases and `pnpm model:check` for the bounded reminder model and its counterexamples.

Never use the workflow UI as booking authority. A pending row indicates a handoff delay, a captured tag records acceptance by the sandbox only, and an uncertain result requires investigation. Do not delete shared histories, replay real mail or paste payloads into logs.
