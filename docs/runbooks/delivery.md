# Investigate delayed activity

Use synthetic IDs. Keep connection strings, credentials, payloads and medical text out of tickets and logs. Check the active profile and clinic first. The timeline displays the latest 50 visible facts. An appointment can exist before activity appears.

| Symptom | Check | Safe action |
|---|---|---|
| Early lab has pending rows | `pnpm reconcile` against the lab database | Expected until the timeline projector runs |
| Local queue tests fail before delivery | Check `docker compose --profile labs ps` for emulator health and Docker CLI access | Run `pnpm infra` and start a fresh test. Credentials and CA rotate on restart. Keep TLS verification enabled |
| Timeline lab returns 503 | Check PostgreSQL connectivity, migration history and timeline read permissions | Restore the query, wait five seconds, try one read |
| Cloud outbox growing | Relay warnings, pod restarts, SQS send permission and expired claims | Restore connectivity. Leases expire after 30 seconds. Do not mark rows sent manually |
| Sent but absent | Worker pod, receive and delete permissions, visible and in-flight counts, oldest age, DLQ and SQL inbox | Restore worker. Wait through the visibility timeout. Check the event UUID once in the inbox |
| DLQ growing | Distinguish malformed or unknown IDs from a prolonged SQL outage | Preserve evidence, fix cause and verify recovery with synthetic data. An authorized operator can redrive valid IDs under supervision. Stop on recurrent failures |

Read-only SQL for an authorized operator on the cloud database

```sql
SELECT count(*) AS pending, count(*) FILTER (WHERE leased_until > now()) AS leased
FROM outbox WHERE sent_at IS NULL;
SELECT count(*) AS sent_without_receipt
FROM outbox o LEFT JOIN activity_inbox i USING(event_id)
WHERE o.sent_at IS NOT NULL AND i.event_id IS NULL;
```

A transient gap is normal. Compare successive samples. Retention can expire and the DLQ is finite. If a confirmed message is missing after expiry, review the fact and receipt before planning a scoped replay with the same ID. Never reset shared volumes or replay a whole queue as a drill. Use `pnpm test:system` and the [model](../../formal/delivery/README.md) to practice.
