import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { consumeActivity, publishNext } from '@careflow/api';
import { clinic } from './clinic';

const plan = fc.record({
  copies: fc.array(fc.constantFrom(0, 1), { maxLength: 6 }),
  attempts: fc.array(fc.constantFrom('before', 'after', 'ack'), { maxLength: 12 }),
});

test('[EVT-003] generated retries preserve one inbox effect per committed outbox ID', async (t) => {
  const { http, staff, patient, slot, db } = await clinic(t, 'cloud');
  const p = await patient();
  const slotId = await slot(await staff('doctor'));
  const { body } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ patientId: p.id, slotId })
    .expect(201);
  await http
    .post('/appointments/' + body.id + '/cancel')
    .set(p.headers)
    .expect(201);
  const ids: string[] = [];
  for (let i = 0; i < 2; i++)
    assert.ok(
      await publishNext(db, async (id) => {
        ids.push(id);
      }),
    );
  assert.notEqual(ids[0], ids[1]);
  const delivery = (earlyAck = false) =>
    fc.asyncProperty(plan, async ({ copies, attempts }) => {
      // Model queue visibility with a finite fault prefix and eventual healthy delivery.
      await db.query('DELETE FROM activity_inbox');
      const queue = [0, 1, ...copies].map((i) => ids[i]);
      const stored = new Set<string>();
      for (let i = 0; queue.length; i++) {
        const outcome = attempts[i] ?? 'ack';
        const id = queue[0];
        if (outcome === 'before') {
          if (earlyAck) queue.shift();
        } else {
          let deleted = false;
          const result = consumeActivity(db, id, async () => {
            if (outcome === 'after') throw new Error('delete lost');
            deleted = true;
            queue.shift();
          });
          if (outcome === 'after') await assert.rejects(result, /delete lost/);
          else assert.ok(await result);
          assert.equal(deleted, outcome === 'ack');
          stored.add(id);
        }
        const entries = await db.query('SELECT event_id FROM activity_inbox ORDER BY event_id');
        assert.deepEqual(
          entries.map((row: { event_id: string }) => row.event_id),
          [...stored].sort(),
        );
      }
      assert.deepEqual(stored, new Set(ids), 'Missing committed effect');
    });
  await fc.assert(delivery(), {
    numRuns: 50,
    seed: Number(process.env.FC_SEED ?? 1701),
    path: process.env.FC_PATH ?? '',
    examples: [[{ copies: [0], attempts: ['before', 'after', 'ack'] }]],
  });

  // Negative control for the same EarlyAck -> WorkerCrash trace as Delivery.tla.
  const broken = await fc.check(delivery(true), { seed: 1701, numRuns: 50 });
  assert.ok(broken.failed && broken.counterexample);
  assert.ok(broken.errorInstance instanceof assert.AssertionError);
  assert.match(broken.errorInstance.message, /Missing committed effect/);
  assert.deepEqual(broken.counterexample[0], { copies: [], attempts: ['before'] });
  t.diagnostic(
    `Early ACK counterexample (shrinks=${broken.numShrinks}) → ${JSON.stringify(broken.counterexample[0])}`,
  );
});
