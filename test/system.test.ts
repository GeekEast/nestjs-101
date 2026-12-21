import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { PDFDocument } from 'pdf-lib';
import {
  CreateQueueCommand,
  DeleteQueueCommand,
  SendMessageCommand,
  ReceiveMessageCommand,
  DeleteMessageCommand,
} from '@aws-sdk/client-sqs';
import { publishNext, consumeActivity } from '@careflow/api';
import { eventually, endpoint, localQueue } from './delivery';
import { api } from './support';
import { clinic } from './clinic';

test('[EVT-003] local delivery records one SQL receipt per event and PDF renders off-thread', async (t) => {
  const { http, staff, patient, slot, db, config, cleanups } = await clinic(t, 'timeline');
  const doctor = await staff('doctor');
  const p = await patient(),
    stranger = await patient();
  const slotId = await slot(doctor);
  const { body } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ slotId, patientId: p.id })
    .expect(201);
  const path = '/appointments/' + body.id;
  await http
    .post(path + '/start')
    .set(doctor.headers)
    .expect(201);
  for (const type of ['certificate', 'pathology'])
    await http
      .post(path + '/documents')
      .set(doctor.headers)
      .send({ type })
      .expect(201);
  await http
    .get(path + '/documents.pdf')
    .set(stranger.headers)
    .expect(404);
  const pdf = await http
    .get(path + '/documents.pdf')
    .set(p.headers)
    .expect('content-type', /pdf/)
    .expect(200);
  assert.equal((await PDFDocument.load(pdf.body)).getPageCount(), 2);
  const allSent = async () =>
    !(await db.query('SELECT * FROM outbox WHERE sent_at IS NULL')).length;
  await eventually(allSent);
  await db.query('UPDATE outbox SET sent_at=NULL');
  await eventually(allSent);
  const receipts = await db.query('SELECT event_id FROM activity_inbox ORDER BY event_id');
  const events = (await http.get('/me/timeline').set(p.headers).expect(200)).body;
  assert.equal(events.length, 2);
  assert.deepEqual(
    events.map((e: { _id: string }) => e._id).sort(),
    receipts.map((r: { event_id: string }) => r.event_id),
  );
  assert.ok(events.every((e: { appointmentId: string }) => e.appointmentId === body.id));
  await http.get('/me/timeline').set(stranger.headers).expect(200, []);
  // Simulate a local upgrade with sent rows but no SQL receipts.
  await db.query('DELETE FROM activity_inbox');
  const restarted = await api(config);
  cleanups.push(() => restarted.close());
  assert.deepEqual(
    await db.query('SELECT event_id FROM activity_inbox ORDER BY event_id'),
    receipts,
  );
});

test('[EVT-003] worker exits before and after SQL commit, visibility timeout redelivers one activity', async (t) => {
  const { http, staff, patient, slot, config, db, cleanups } = await clinic(t, 'cloud');
  const sqs = localQueue(),
    QueueUrl = endpoint + '/000000000000/' + config.namespace;
  await sqs.send(new CreateQueueCommand({ QueueName: config.namespace }));
  cleanups.push(async () => {
    try {
      await sqs.send(new DeleteQueueCommand({ QueueUrl }));
    } finally {
      sqs.destroy();
    }
  });
  const p = await patient();
  const slotId = await slot(await staff('doctor'));
  await http.post('/appointments').set(p.headers).send({ patientId: p.id, slotId }).expect(201);
  const [{ event_id: id }] = await db.query('SELECT event_id FROM outbox');
  assert.ok(
    await publishNext(db, async (MessageBody) => {
      assert.ok((await sqs.send(new SendMessageCommand({ QueueUrl, MessageBody }))).MessageId);
    }),
  );
  const entries = async () => (await http.get('/me/timeline').set(p.headers).expect(200)).body;
  for (const stage of ['before', 'after']) {
    const child = fork(require.resolve('./crash-worker'), [stage], { timeout: 15000 });
    const exited = once(child, 'exit');
    child.send({ database: config.database, QueueUrl, id });
    assert.deepEqual(await exited, [stage === 'before' ? 71 : 72, null]);
    assert.equal((await entries()).length, stage === 'before' ? 0 : 1);
  }
  const saved = await entries();
  assert.ok(saved[0].notification);
  const { Messages } = await sqs.send(
    new ReceiveMessageCommand({ QueueUrl, WaitTimeSeconds: 5 }),
  );
  const retry = Messages?.[0];
  assert.ok(retry?.ReceiptHandle);
  assert.equal(retry.Body, id);
  assert.ok(
    await consumeActivity(db, id, async () => {
      await sqs.send(
        new DeleteMessageCommand({ QueueUrl, ReceiptHandle: retry.ReceiptHandle }),
      );
    }),
  );
  assert.deepEqual(await entries(), saved);
  assert.equal(
    (await sqs.send(new ReceiveMessageCommand({ QueueUrl, WaitTimeSeconds: 1 }))).Messages
      ?.length ?? 0,
    0,
  );
});
