import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { runNotifications } from '@careflow/api';
import { clinic } from './clinic';

test(
  'an offline worker catches up through real Temporal, Mailpit and the patient API',
  { timeout: 90000 },
  async (t) => {
    const c = await clinic(t, 'care');
    const { http, db, staff, patient, slot } = c;
    c.config.notifications = true;
    const p = await patient();
    const doctor = await staff('doctor');
    const {
      body: { id },
    } = await http
      .post('/appointments')
      .set(p.headers)
      .send({ slotId: await slot(doctor), patientId: p.id })
      .expect(201);
    const read = async () => (await http.get('/notifications').set(p.headers).expect(200)).body;
    assert.equal((await read()).total, 0);
    const stop = new AbortController();
    const worker = runNotifications(db, stop.signal, 'test-' + randomUUID());
    c.cleanups.push(async () => {
      stop.abort();
      await worker;
    });
    async function expectDelivery(kind: string) {
      for (let i = 0; i < 100; i++) {
        const latest = (await read()).items[0];
        if (latest?.kind === kind && latest.email === 'captured') {
          const response = await fetch(
            'http://127.0.0.1:8025/api/v1/search?query=tag%3Acf-' + latest.id,
          );
          const result = (await response.json()) as { messages: unknown[] };
          assert.equal(result.messages.length, 1);
          return;
        }
        await delay(200);
      }
      assert.fail('missing captured ' + kind);
    }
    await expectDelivery('booked');
    await http
      .post('/appointments/' + id + '/reschedule')
      .set(p.headers)
      .send({ expectedVersion: 1, slotId: await slot(doctor, '2099-02-01T10:00:00Z') })
      .expect(201);
    await expectDelivery('rescheduled');
    await http
      .post('/appointments/' + id + '/cancel')
      .set(p.headers)
      .expect(201);
    await expectDelivery('cancelled');
    assert.equal((await read()).unread, 3);
  },
);
