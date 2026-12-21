import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { intro } from '../src/intro';
import { randomUUID } from 'node:crypto';

test('in-process Nest wiring rejects forged fields and conflicting visits', async (t) => {
  const app = await intro();
  t.after(() => app.close());
  const http = request(app.getHttpServer());
  const common = { name: 'Demo', password: randomUUID() };
  await http
    .post('/patients')
    .send({ ...common, handle: 'p_sam', role: 'admin' })
    .expect(400);
  const patient = await http
    .post('/patients')
    .send({ ...common, handle: 'p_sam' })
    .expect(201);
  const doc = await http
    .post('/practitioners')
    .send({ ...common, handle: 'dr_lee', specialty: 'demo', qualification: 'test' })
    .expect(201);
  const slot = await http
    .post('/slots')
    .send({ doctorId: doc.body.id, startsAt: '2035-01-01T12:00:00Z' })
    .expect(201);
  const input = { patientId: patient.body.id, slotId: slot.body.id };
  await http.post('/appointments').send(input).expect(201);
  await http.post('/appointments').send(input).expect(409);
  assert.ok(!patient.body.password);
});
