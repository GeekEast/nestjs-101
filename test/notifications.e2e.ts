import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { runNotifications } from '@careflow/api';
import { clinic, startConsultation } from './clinic';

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
    const other = await patient();
    const { base, id: source } = await startConsultation(
      c,
      doctor,
      other,
      '2099-01-03T03:00:00Z',
    );
    await http
      .post(base + '/notes')
      .set(doctor.headers)
      .send({ notes: 'Private', summary: 'Shared', expectedRevision: 0 })
      .expect(201);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(
      new Date(),
    );
    await http
      .post(base + '/complete-with-follow-up')
      .set(doctor.headers)
      .query({ expectedRevision: 1 })
      .send({ from: today, to: '2099-01-03', anyDoctor: false, modes: ['video'] })
      .expect(201);
    const work = randomUUID();
    await http
      .post('/continuity')
      .set(doctor.headers)
      .send({
        id: work,
        kind: 'investigation',
        visit: source,
        title: 'Review',
        body: 'Synthetic only',
        due: '2020-01-01',
      })
      .expect(204);
    const stop = new AbortController();
    const worker = runNotifications(db, stop.signal, 'test-' + randomUUID());
    c.cleanups.push(async () => {
      stop.abort();
      await worker;
    });
    async function expectDelivery(kind: string) {
      for (let i = 0; i < 100; i++) {
        const latest =
          kind === 'recall'
            ? (
                await http.get('/notifications/inbox').set(other.headers).expect(200)
              ).body.items.find((item: { kind: string }) => item.kind === 'recall')
            : (await read()).items[0];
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
    await expectDelivery('recall');
    for (let n = 0; n < 80; n++) {
      if ((await db.query('SELECT 1 FROM care_alerts WHERE item=$1', [work])).length) break;
      await delay(200);
    }
    assert.deepEqual(await db.query('SELECT kind FROM care_alerts WHERE item=$1', [work]), [
      { kind: 'escalated' },
    ]);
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
