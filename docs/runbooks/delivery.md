# Delivery and reconciliation runbook

Use synthetic lab data only. Start with `docker compose --profile distributed ps` and `pnpm reconcile` from the root. Record the lab mode, request ID, appointment ID and event version. Keep notes, tokens, passwords and raw payloads out of logs and tickets.

| Signal | First check | Next step | Recovery evidence |
|---|---|---|---|
| Pending rows in postgres, secure, clinics or care | Check the selected lab | Start timeline with MongoDB or distributed with its worker when projection is needed | Pending count decreases |
| Pending rows keep growing with a relay | Inspect RabbitMQ health and API relay warnings, or Mongo health for local projection | Restore the failing dependency. The relay retries outstanding rows | New facts reach activity and backlog drains |
| No pending rows but a missing activity | Check worker status and Rabbit queue depth. Confirm the patient's clinic and the latest-50 limit | Restart the worker if absent. Inspect the event ID and consumer warnings | One activity entry per event ID |
| 503 or circuit_open | Check NATS, worker and MongoDB independently | Restore the worker. Wait five seconds and issue one probe | Successful lookup and current SQL detail |
| Lost match acknowledgement | Compare the ticket UUID to an appointment using the assigned clinician's calendar | If a visit exists, verify the current queue head before a retry. A new head can represent another patient | Exactly one visit and no lingering original ticket |
| Reconciliation issues | Compare the affected ID, ordered versions, snapshot and invoice | Preserve evidence. Pause affected changes and investigate before proposing repair | No mismatches in a subsequent read-only scan |

## Read-only probes

```sh
docker compose exec postgres psql -U careflow -d careflow -c "SELECT count(*), min(seq) FROM outbox WHERE sent_at IS NULL"
docker compose --profile distributed exec rabbit rabbitmqctl list_queues name messages_ready messages_unacknowledged consumers
docker compose --profile distributed exec mongo mongosh --quiet careflow --eval "db.activity.countDocuments()"
```

Counts can differ during delivery. A broker confirm may precede the worker write. Invalid messages are rejected without a parking queue in this lab. Avoid bulk replay and queue purges. Reproduce a suspected duplicate with `pnpm test:system` in the [isolated harness](../../test/system.test.ts). See the [failure drills](../labs.md#8-isolate-failures).

For a crash between the Mongo write and ACK, compare RabbitMQ's message ID with the activity document's `_id`. The worker can receive the same ID again. Use `pnpm model:check delivery` to walk the [failure traces](../../formal/delivery/README.md). Persistent redelivery can leave a queue busy even with one document per event.
