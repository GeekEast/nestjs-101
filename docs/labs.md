# Eight experiments

Use [the startup table](../README.md#progressive-milestones). Each checkpoint has a probe and a design change to defend in review. Run destructive fault injections only inside the test harness, which creates an isolated database per scenario.

## 1. Draw the boundary

Start `pnpm lab` and run `pnpm demo`. Inspect [composition](../apps/api/src/app.module.ts), [directory](../apps/api/src/directory.ts), [DTOs](../apps/api/src/dto.ts) and [HTTP pipeline](../apps/api/src/http.ts). The simplest implementation is [intro.ts](../apps/api/src/intro.ts). It provides the comparison case for replacing an in-process Map with a database constraint.

Use [Swagger](http://127.0.0.1:3100/docs) for a manual run. Copy the ID from each response.

| Operation | Request |
|---|---|
| POST /patients | `{"handle":"p_alex","name":"Alex Demo","password":"local-synthetic-pass"}` |
| GET /practitioners?limit=1 | Copy the seeded doctor's ID |
| POST /slots | `{"doctorId":"<uuid>","startsAt":"2035-02-01T09:30:00Z"}` |
| POST /appointments | `{"patientId":"<uuid>","slotId":"<uuid>"}` |
| GET /appointments/{id} | Compare `state` with the ordered events |

Repeat the booking. Expect 409. Add the property `role` to registration or request `?limit=101`. Expect 400. A valid numeric query string becomes a number. Inspect `X-Request-Id` and `Server-Timing`.

**Design exercise.** Add keyset pagination to available slots. Define a cursor over start time and ID. Test equal timestamps, an intervening booking, a cursor from another clinic and an empty final page. Document which changes can still move records across pages.

## 2. Prove the invariant under contention

Run `pnpm test:db` and inspect [the race test](../test/postgres.test.ts). Two independent Nest containers in one Node test process share PostgreSQL. Eight patients contend. Expect one 201, seven 409s, one valid cancellation and one rejected cancellation. A deliberately failing outbox constraint verifies atomic rollback.

```sh
docker compose exec postgres psql -U careflow -d careflow -c "SELECT indexname,indexdef FROM pg_indexes WHERE tablename='appointments'"
pnpm reconcile
```

**Design exercise.** Replace the fixed half-hour grid with variable duration. Write a failing two-connection test for 09:00–09:45 against 09:30–10:00. Adjacent visits must succeed. Protect practitioner and patient separately and permit reuse after cancellation. Describe the migration order and the write cost.

## 3. Test identity and object access

Start `pnpm start secure`. Register a fresh synthetic patient in `north`. Use `POST /auth/token` with `{"handle":"doctor","password":"<value from .env>"}`. The response includes the actor ID and a bearer token. Paste only the token into **Authorize**. To exercise sessions, clear bearer authorization, call `POST /auth/session` in the same browser and then `DELETE /auth/session`. A bearer header takes precedence. Both credentials expire after 15 minutes.

| Seeded handle or account | Credential | Expected boundary |
|---|---|---|
| doctor, second | DOCTOR_PASSWORD, SECOND_PASSWORD | Publish own slots. Consult only on assigned visits |
| desk | DESK_PASSWORD | Schedule for others. Chart and audit forbidden |
| admin | ADMIN_PASSWORD | Create practitioners, schedule, inspect audit and simulate finance. No chart access |
| p_… | Password from registration | Schedule for self, request review and access own records |
| dr_… | Password from admin creation | Practitioner permissions |

Try a valid actor with another patient's ID, a forged bearer value, and an old cookie after logout. Compare 403 on denied capability with 404 on an out-of-scope visit. The complete relationship checks become visible in step 5.

**Design exercise.** Revoke one practitioner's consult grant while their JWT is still valid. Define the maximum staleness budget. Compare token lifetime, online grant checks and per-actor versions. Test both JWT and cookie behavior across two replicas.

## 4. Separate tenants and lifetimes

Start `pnpm start clinics`. Run `pnpm demo clinics south`. Select `x-clinic` on both login and subsequent requests. The default is north. Demo staff use the same passwords in both clinics but distinct member IDs. A north token plus a south header should fail with 403. A south token using a north appointment ID should see 404.

Read [the context strategy](../apps/api/src/access/clinic.ts) and [guard](../apps/api/src/access/access.ts). The strategy runs before authorization. Two preallocated subtree IDs prevent arbitrary headers from growing a cache. Only policy belongs there. Later in the care lab compare north and south fees of 8000 and 6500 synthetic cents. The database tests alternate north → south → north. Repeat a conflicting booking with `Accept-Language: es-MX`. The error code stays `occupied`.

**Design exercise.** Add policy revisioning. Change the fee while a consultation is in progress. Decide whether booking, start or completion fixes the price. Persist the chosen revision and verify existing invoices remain stable.

## 5. Model a consultation

Start `pnpm start care` and run `pnpm demo care`. Read [the state machine](../apps/api/src/appointments/domain.ts), [chart edits](../apps/api/src/care/consultations.ts) and [billing](../apps/api/src/care/billing.ts).

Starting from the step 1 requests with appropriate identities, use `/appointments/{id}` as the prefix.

| Actor | POST suffix and body | Expected effect |
|---|---|---|
| Assigned doctor | `/start` | In progress. The assigned clinician can now read the patient's profile |
| Doctor | `/notes` · `{"notes":"Demo encounter"}` | Chart updated, note text absent from public events |
| Patient | `/prescription` | A mock request becomes pending |
| Doctor | `/complete` | 422, no invoice |
| Doctor | `/prescription/decision` · `{"decision":"declined"}` | Request resolved |
| Doctor | `/documents` · `{"type":"referral"}` | Training document marker. Also accepts certificate and pathology |
| Doctor | `/complete` | One invoice, one completion fact, chart locked |

Admin can simulate `POST /invoices/{id}/pay` with `{"channel":"card"}` or `{"channel":"medicare"}`, then `POST /invoices/{id}/refund`. Here the ID is the appointment ID. Repeating either transition returns 409.

**Design exercise.** Add `If-Match` to rescheduling. Make two clients read v1 and propose different slots. One move succeeds, the stale request gets 412 and writes no event. Compare this to the existing serialized last-write behavior.

## 6. Extract a read model

Start MongoDB, run `pnpm start timeline` and `pnpm demo timeline`. Inspect the output of `pnpm reconcile`. The relay also drains earlier outbox rows. A patient can read the latest 50 activities via `GET /me/timeline`. The worker thread behind `GET /appointments/{id}/documents.pdf` takes only a visit ID and document kinds.

```sh
docker compose --profile distributed exec mongo mongosh --quiet careflow --eval "db.activity.find().sort({at:-1}).limit(3).toArray()"
```

**Design exercise.** Rebuild activity into a second collection while new writes continue. Deliver a duplicate and reverse the order of two events. Assert the same event-ID set and prove why a monotonically allocated sequence may differ from commit order. A timestamp alone cannot establish per-visit order.

## 7. Match the next patient

Run `pnpm infra`, start `pnpm start distributed` and run `pnpm worker` separately. Run `pnpm demo distributed`. A patient joins with `POST /waiting-room/join`. The next practitioner offers one of their available slots with `POST /waiting-room/match` and `{"slotId":"<uuid>"}`.

Run `pnpm test:system`. [The system test](../test/system.test.ts) removes its own empty queue and checks that an unroutable publish stays pending. It then republishes a confirmed outbox row, races two doctors for one patient and recreates the state after a successful SQL commit and a lost queue acknowledgement. Inspect the ticket ID, appointment ID and event count.

**Design exercise.** Support patient withdrawal during matching. Define the winning operation at a precise persistence boundary. A solution must reject a late match after acknowledged withdrawal or explicitly compensate it. Avoid holding a PostgreSQL transaction across a NATS call.

## 8. Isolate failures

Keep the distributed API and worker running. Use a patient bearer token in Swagger. Save a fresh scheduled appointment ID and wait for the booking to appear in `GET /me/timeline`.

| Injection | Expected observation | Recovery |
|---|---|---|
| Stop the worker with Ctrl+C and query the timeline four times quickly | First three calls yield 503. Fourth reports `circuit_open`. SQL history remains readable | Restart `pnpm worker`. After five seconds the next probe should succeed |
| `docker compose --profile distributed stop rabbit` then cancel the appointment | Cancellation commits. `pnpm reconcile` shows pending delivery. A reachable timeline can still show only the booking | `docker compose --profile distributed start rabbit`. Poll until the cancellation appears |
| Repeat publication in the isolated system test | Two messages can correspond to one inbox entry | Verify the unique Mongo key and manual acknowledgement order |
| Run the isolated drift scenario in `pnpm test:db` | A changed snapshot version yields `snapshot drift` twice | The checker never repairs rows. Test cleanup discards the temporary database |

**Review prompt.** Which failures are retryable, which have ambiguous outcomes, and which are permanent? Propose deadlines, alert thresholds for oldest pending age, and a dead-letter replay policy. Distinguish partition behavior from ordinary asynchronous lag.
