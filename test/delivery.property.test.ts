import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { NestFactory } from '@nestjs/core';
import { Projection } from '@careflow/activity';
import type { Fact } from '@careflow/contracts';
import { WorkerModule } from '@careflow/worker';
import { distributed, eventually } from './delivery';

const plan = fc.record({
  copies: fc.array(fc.constantFrom(0, 1), { maxLength: 6 }),
  attempts: fc.array(fc.constantFrom('before', 'after', 'ack'), { maxLength: 12 }),
});

test('[EVT-003] generated retries preserve one inbox effect per committed outbox ID', async (t) => {
  const { http, staff, patient, slot, config, db, channel, q, mongo, cleanups } =
    await distributed(t);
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
  await eventually(
    async () =>
      (await db.query('SELECT event_id FROM outbox WHERE sent_at IS NOT NULL')).length === 2,
  );
  const ids: string[] = (await db.query('SELECT event_id FROM outbox ORDER BY seq')).map(
    (row: { event_id: string }) => row.event_id,
  );
  const source: Buffer[] = [];
  for (const id of ids) {
    const msg = await channel.get(q, { noAck: false });
    assert.ok(msg);
    assert.equal(msg.properties.messageId, id);
    source.push(msg.content);
    channel.ack(msg);
  }
  const worker = await NestFactory.createApplicationContext(WorkerModule.register(config), {
    logger: false,
    abortOnError: false,
  });
  cleanups.push(() => worker.close());
  const projector = worker.get(Projection);
  const activity = mongo.collection<{ _id: string; notification: string; kind: string }>(
    'activity',
  );

  const delivery = (earlyAck = false) =>
    fc.asyncProperty(plan, async ({ copies, attempts }) => {
      // A fresh queue per trial keeps failing runs and shrink attempts independent.
      const { queue } = await channel.assertQueue('', { durable: false, exclusive: true });
      try {
        await activity.deleteMany({ _id: { $in: ids } });
        for (const index of [0, 1, ...copies]) {
          channel.sendToQueue(queue, source[index], { messageId: ids[index] });
        }
        const stored = new Set<string>();
        let remaining = 2 + copies.length;
        // A finite fault prefix is followed by healthy delivery, as in Recovery.
        for (let i = 0; remaining > 0; i++) {
          const msg = await channel.get(queue, { noAck: false });
          assert.ok(msg, 'A delivery disappeared before ACK');
          const event: Fact = JSON.parse(msg.content.toString());
          assert.equal(event.eventId, msg.properties.messageId);
          const outcome = attempts[i] ?? 'ack';
          if (outcome !== 'before') {
            await projector.deliver(event);
            stored.add(event.eventId);
          }
          if (outcome === 'ack' || (earlyAck && outcome === 'before')) {
            channel.ack(msg);
            remaining--;
          } else {
            // Model channel loss at the broker boundary. The process test kills the worker.
            channel.nack(msg, false, true);
          }
          const docs = await activity.find().toArray();
          assert.deepEqual(docs.map((d) => d._id).sort(), [...stored].sort());
          for (const doc of docs) {
            assert.equal(doc.kind, doc._id === ids[0] ? 'booked' : 'cancelled');
            assert.ok(doc.notification);
          }
        }
        assert.deepEqual(stored, new Set(ids), 'Missing committed effect');
        assert.equal((await channel.checkQueue(queue)).messageCount, 0);
      } finally {
        await channel.deleteQueue(queue);
      }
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
