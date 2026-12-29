import * as fc from 'fast-check';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { clinic } from './clinic';
import { api } from './support';

test('[SCH-003 SCH-008 SCH-009] a lost reply across replicas never duplicates a booking or cancels a newer time', async (t) => {
  const { http, config, cleanups, patient, staff, slot, db } = await clinic(t, 'care');
  const other = await api(config);
  cleanups.push(() => other.close());
  const peer = request(other.getHttpServer());
  const p = await patient(),
    doctor = await staff('doctor');
  const slotId = await slot(doctor),
    second = await slot(doctor, '2099-01-01T10:00:00Z');
  const key = randomUUID();
  const book = (h: typeof http, id = slotId) =>
    h
      .post('/appointments')
      .set(p.headers)
      .set('Idempotency-Key', key)
      .send({ slotId: id, patientId: p.id });
  const [a, b] = await Promise.all([book(http).expect(201), book(peer).expect(201)]);
  assert.deepEqual(a.body, b.body);
  assert.ok(a.headers.etag);
  const conflict = await book(peer, second).expect(409);
  assert.equal(conflict.body.code, 'key_reused');
  assert.match(conflict.headers['content-type'], /application\/problem\+json/);
  assert.equal(conflict.body.requestId, conflict.headers['x-request-id']);
  const path = '/appointments/' + a.body.id;
  const moveKey = randomUUID();
  const move = () =>
    peer
      .post(path + '/reschedule')
      .set(p.headers)
      .set('If-Match', a.headers.etag)
      .set('Idempotency-Key', moveKey)
      .send({ slotId: second });
  const moved = await move().expect(201);
  assert.deepEqual((await move().expect(201)).body, moved.body);
  assert.notEqual(moved.headers.etag, a.headers.etag);
  const cancel = (tag: string) =>
    http
      .post(path + '/cancel')
      .set(p.headers)
      .set('If-Match', tag);
  await cancel('bad').expect(400);
  await cancel(a.headers.etag).expect(412);
  const cancelKey = randomUUID();
  const cancelOnce = () => cancel(moved.headers.etag).set('Idempotency-Key', cancelKey);
  const cancelled = await cancelOnce().expect(201);
  assert.deepEqual((await cancelOnce().expect(201)).body, cancelled.body);
  await cancel(cancelled.headers.etag).set('Idempotency-Key', randomUUID()).expect(409);
  assert.deepEqual((await book(http).expect(201)).body, a.body);
  for (const table of ['facts', 'outbox', 'audit'])
    assert.equal((await db.query('SELECT * FROM ' + table)).length, 3);
});

test('[IAM-007] signing in again invalidates the presented session on the other replica', async (t) => {
  const { http, config, cleanups, register } = await clinic(t, 'cloud');
  const app = await api(config);
  cleanups.push(() => app.close());
  const peer = request(app.getHttpServer());
  const { handle, password } = await register();
  const login = () =>
    http.post('/auth/session').set('x-careflow-portal', 'patient').send({ handle, password });
  const cookie = (r: request.Response) => String(r.headers['set-cookie'][0]).split(';')[0];
  const first = cookie(await login().expect(201));
  const next = cookie(await login().set('Cookie', first).expect(201));
  assert.notEqual(first, next);
  const read = (c: string) =>
    peer.get('/auth/session').set('x-careflow-portal', 'patient').set('Cookie', c);
  await read(first).expect(401);
  await read(next).expect(200);
});
test('[SCH-008] distinct authenticated requests cannot borrow a receipt and failed commands never reserve keys', async (t) => {
  const { http, patient, staff, slot, db } = await clinic(t, 'care');
  const p = await patient(),
    other = await patient(),
    doctor = await staff('doctor');
  const id = await slot(doctor),
    second = await slot(doctor, '2099-01-01T10:00:00Z');
  const key = randomUUID();
  const post = (who: typeof p, slotId: string, patientId = who.id) =>
    http
      .post('/appointments')
      .set(who.headers)
      .set('Idempotency-Key', key)
      .send({ patientId, slotId });
  await post(p, id, other.id).expect(403);
  const original = await post(p, id).expect(201);
  await post(other, id, p.id).expect(403);
  await post(other, id).expect(409);
  const independent = await post(other, second).expect(201);
  assert.notEqual(independent.body.id, original.body.id);
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }),
      async (attempts) => {
        for (const repeat of attempts) {
          const result = await post(p, repeat ? id : second).expect(repeat ? 201 : 409);
          if (repeat) assert.deepEqual(result.body, original.body);
          else assert.equal(result.body.code, 'key_reused');
        }
      },
    ),
    { numRuns: 10 },
  );
  assert.equal((await db.query('SELECT * FROM request_receipts')).length, 2);
  assert.equal((await db.query('SELECT * FROM outbox')).length, 2);
  await db.query("UPDATE request_receipts SET expires_at=now()-interval '1 minute'");
  const fresh = await slot(doctor, '2099-01-01T11:00:00Z');
  await post(p, fresh).expect(201);
  assert.equal((await db.query('SELECT * FROM request_receipts')).length, 1);
});

test('problem responses correlate validation, authentication and missing routes without echoing input', async (t) => {
  const { http } = await clinic(t, 'care');
  const invalid = randomUUID();
  const responses = [
    await http.post('/auth/token').send({ password: invalid, unexpected: invalid }).expect(400),
    await http.get('/auth/session').expect(401),
    await http.get('/unknown/' + invalid).expect(404),
  ];
  for (const { headers, status, body } of responses) {
    assert.match(headers['content-type'], /^application\/problem\+json/);
    assert.match(body.type, /^urn:careflow:problem:/);
    assert.equal(body.status, status);
    assert.equal(body.requestId, headers['x-request-id']);
    assert.equal(body.retryable, false);
    assert.ok(!JSON.stringify(body).includes(invalid));
  }
});
