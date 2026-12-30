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

Read [the context strategy](../apps/api/src/access/clinic.ts) and [guard](../apps/api/src/access/access.ts). The strategy runs before authorization. Two preallocated subtree IDs prevent arbitrary headers from growing a cache. Only policy belongs there. Later in the care lab compare north and south fees of 8000 and 6500 synthetic cents. The database tests alternate north → south → north. Repeat a conflicting booking with `Accept-Language: en-AU` and then omit the header. The English wording changes and the error code stays `occupied`.

**Design exercise.** Add policy revisioning. Change the fee while a consultation is in progress. Decide whether booking, start or completion fixes the price. Persist the chosen revision and verify existing invoices remain stable.

### P0-11 · Inspect the hybrid service catalogue

In the care lab, sign in as a synthetic North patient and call `GET /care-catalogue` through Swagger. Expect General consultation with video, phone and two in-person options. Only the latter include site addresses. Check that this works before publishing any slots.

Change only the clinic header to South and expect 403. Sign in with a South practitioner instead and expect one in-person site. Compare the results with `GET /slots`. Which result can tell a patient whether a doctor is available? See [the service-first design](decisions/0034-hybrid-catalogue.md).

## 5. Model a consultation

Start `pnpm start care` and run `pnpm demo care`. Read [the state machine](../apps/api/src/appointments/domain.ts), [chart edits](../apps/api/src/care/consultations.ts) and [billing](../apps/api/src/care/billing.ts).

For a [versioned summary](runbooks/product-acceptance.md#visit-history-and-consultation-summary), save `POST /appointments/{id}/notes` with `notes`, `summary`, optional `followUp` and `expectedRevision: 0`. Pass the returned revision as `expectedRevision` on subsequent saves and as a query parameter on completion. Compare patient and clinician chart reads before and after completion. Page through `GET /visits?limit=8&offset=0`. The following notes-only lab remains compatible.

Starting from the step 1 requests with appropriate identities, use `/appointments/{id}` as the prefix.

| Actor | POST suffix and body | Expected effect |
|---|---|---|
| Patient | `/check-in` · `{"expectedVersion":1}` | Supply the current appointment version. Keep the returned `arrivalId` |
| Assigned doctor | `/call` · `{"arrivalId":"<uuid>"}` | Reserve this call. Compare `GET /consultation-room` in both sessions |
| Assigned doctor | `/start?arrivalId=<uuid>` | In progress. The assigned clinician can now read the patient's profile |
| Doctor | `/notes` · `{"notes":"Demo encounter"}` | Chart updated, note text absent from public events |
| Patient | `/prescription` | A mock request becomes pending |
| Doctor | `/complete` | 422, no invoice |
| Doctor | `/prescription/decision` · `{"decision":"declined"}` | Request resolved |
| Doctor | `/documents` · `{"type":"referral"}` | Training document marker. Also accepts certificate and pathology |
| Doctor | `/complete` | One invoice, one completion fact, chart locked |

Admin can simulate `POST /invoices/{id}/pay` with `{"channel":"card"}` or `{"channel":"medicare"}`, then `POST /invoices/{id}/refund`. Here the ID is the appointment ID. Repeating either transition returns 409.

**Patient payment exercise.** As the patient, list your invoices with `GET /invoices`. Pending invoices come first, then settled invoices. Each group is ordered by visit time and appointment ID, newest first. Dates describe visits. The list shows current payment status, not a transaction ledger.

Send `POST /invoices/{id}/simulate-payment` twice with `{"channel":"card"}`. Both return 204 for an owned card payment. A row lock serializes attempts and the status update and audit insert commit together. Check the single audit entry. Try a different patient (404), a client-supplied amount (400), then a retry after a staff refund (409). The existing [Lean proof](../formal/lean/CareFlow.lean) covers balance under repeated full payments and refunds. The database test covers access, locking and rollback. Next try [Stripe Sandbox](runbooks/product-acceptance.md#stripe-sandbox). Stop the listener before paying, then recover through **Pay now** and confirm the amount again. Explain why a payment intent and a row lock are both useful.

**Concurrency exercise.** Open one booking in two tabs and review two different times with the same clinician. Confirm both. Inspect `POST /appointments/{id}/reschedule`. Both send `expectedVersion: 1`. Only one succeeds and the other receives 409 with code `stale`. Check for one reschedule fact. Compare the [two-tab model](../formal/scheduling/Reschedule.tla) with the legacy API behavior when the version is omitted. As an extension, design an HTTP `If-Match` variant using 412 and decide how to handle conflicting preconditions.

## 6. Extract a read model

With the migrated PostgreSQL database running, start `pnpm start timeline` and `pnpm demo timeline`. Inspect the output of `pnpm reconcile`. The relay also drains earlier outbox rows. A patient can read the latest 50 activities via `GET /me/timeline`. The worker thread behind `GET /appointments/{id}/documents.pdf` takes only a visit ID and document kinds.

```sh
docker compose exec postgres psql -U careflow -d careflow -c "SELECT event_id, received_at FROM activity_inbox ORDER BY received_at DESC LIMIT 3"
```

**Design exercise.** Build a second SQL view from the same receipts while new writes continue. Deliver a duplicate and reverse the order of two events. Assert the same event-ID set and prove why a monotonically allocated sequence may differ from commit order. A timestamp alone cannot establish per-visit order.

## 7. Match the next patient

Run `pnpm infra` and `pnpm test:db`. In [the cloud test](../test/cloud.test.ts), repeat `POST /waiting-room/join`, try matching an occupied slot and then race two `POST /waiting-room/match` calls. Verify the failed booking preserves the ticket and only one new appointment can reuse its ID.

**Exercise**. Add patient withdrawal. Show that a match which read the head before a committed withdrawal cannot create a visit afterward.

## 8. Isolate failures

Run `pnpm test:system`. Observe the same UUID after two worker exits. Inspect visibility timeout and deletion in the [test](../test/system.test.ts). Compare with `pnpm test:property` and `pnpm model:check delivery` using the [verification walkthrough](labs/verification.md).

**Exercise**. In the isolated test, let the old relay finish after a second claim. Remove the token predicate and explain the failing assertion. Restore it before committing. Compare a queue outage with a PostgreSQL outage. Which operations can still commit while the projection lags?

## 9. Deploy a modular monolith locally

Follow the [cloud lab](cloud.md). Inspect readiness versus liveness, migration ordering and recovery from duplicate delivery. Stop before AWS provisioning until you have a disposable account and a budget.

## 10-15. Rehearse the release

Continue with the [offline exercises](rehearsal.md) and [operator checklist](runbooks/sandbox.md).
