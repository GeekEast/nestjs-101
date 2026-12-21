import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { connect } from 'amqplib';
import { createConnection } from 'mongoose';
import { NestFactory } from '@nestjs/core';
import { PDFDocument } from 'pdf-lib';
import { queue } from '@careflow/contracts';
import { WorkerModule } from '@careflow/worker';
import { clinic } from './clinic';

async function eventually(check: () => Promise<boolean>) {
  for (let n = 0; n < 80; n++) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail('Timed out waiting for projection');
}

test('[EVT-003] direct projector uses one Mongo document per event and PDF renders off-thread', async (t) => {
  const { http, staff, patient, slot, db, config, cleanups } = await clinic(t, 'timeline');
  const mongo = await createConnection(config.mongo).asPromise();
  cleanups.unshift(async () => {
    await mongo.dropDatabase();
    await mongo.close();
  });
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
  assert.equal((await http.get('/me/timeline').set(p.headers).expect(200)).body.length, 2);
  await http.get('/me/timeline').set(stranger.headers).expect(200, []);
});

async function distributed(t: TestContext) {
  const lab = await clinic(t, 'distributed');
  const { config, cleanups } = lab;
  const mongo = await createConnection(config.mongo).asPromise();
  cleanups.unshift(async () => {
    await mongo.dropDatabase();
    await mongo.close();
  });
  const broker = await connect(config.rabbit);
  const channel = await broker.createChannel();
  const q = queue(config);
  await channel.assertQueue(q, { durable: true });
  cleanups.unshift(async () => {
    await channel.deleteQueue(q);
    await broker.close();
  });
  return { ...lab, mongo, channel, q };
}

test('[EVT-003] worker crashes before and after Mongo commit leave one effect on redelivery', async (t) => {
  const { http, staff, patient, slot, db, config, cleanups, mongo, channel, q } =
    await distributed(t);
  const p = await patient();
  const slotId = await slot(await staff('doctor'));
  const { body } = await http
    .post('/appointments')
    .set(p.headers)
    .send({ patientId: p.id, slotId })
    .expect(201);
  await eventually(
    async () => (await db.query('SELECT * FROM outbox WHERE sent_at IS NOT NULL')).length === 1,
  );
  const [{ event_id: eventId }] = await db.query('SELECT event_id FROM outbox');
  const activity = mongo.collection<{ _id: string; notification: string; kind: string }>(
    'activity',
  );

  for (const stage of ['before', 'after']) {
    const child = fork(require.resolve('./crash-worker'), [stage], { timeout: 15000 });
    const exited = once(child, 'exit');
    const { namespace, mongo, nats, rabbit } = config;
    child.send({ namespace, mongo, nats, rabbit });
    assert.deepEqual(await exited, [stage === 'before' ? 71 : 72, null]);
    await eventually(async () => (await channel.checkQueue(q)).messageCount === 1);
    assert.equal(await activity.countDocuments(), stage === 'before' ? 0 : 1);
  }

  const saved = await activity.findOne({ _id: eventId });
  assert.ok(saved?.notification);
  const retry = await channel.get(q, { noAck: false });
  assert.ok(retry && retry.fields.redelivered);
  assert.equal(retry.properties.messageId, eventId);
  channel.nack(retry, false, true);

  // A second fact can only pass prefetch(1) after the retry is settled.
  const worker = await NestFactory.createApplicationContext(WorkerModule.register(config), {
    logger: false,
    abortOnError: false,
  });
  cleanups.push(() => worker.close());
  await http
    .post('/appointments/' + body.id + '/cancel')
    .set(p.headers)
    .expect(201);
  await eventually(async () => (await activity.countDocuments({ kind: 'cancelled' })) === 1);
  assert.equal(await activity.countDocuments(), 2);
  assert.deepEqual(await activity.findOne({ _id: eventId }), saved);
  assert.equal((await channel.checkQueue(q)).messageCount, 0);
});

test('[EVT-003 WRM-001] broker redelivery, waiting-room contention, lost ack and outage', async (t) => {
  const { http, staff, patient, slot, db, config, cleanups, mongo, channel, q } =
    await distributed(t);
  const patientA = await patient();
  const a = await staff('doctor'),
    b = await staff('second');
  const first = await slot(a);
  const booked = await http
    .post('/appointments')
    .set(patientA.headers)
    .send({ patientId: patientA.id, slotId: first })
    .expect(201);
  const sent = async () =>
    !(await db.query('SELECT * FROM outbox WHERE sent_at IS NULL')).length;
  await eventually(sent);
  // Delete only this test's empty queue after consuming the buffered message.
  const original = await channel.get(q, { noAck: false });
  assert.ok(original);
  channel.ack(original);
  await channel.deleteQueue(q);
  await db.query('UPDATE outbox SET sent_at=NULL');
  // A confirm alone would incorrectly mark an unroutable message sent.
  await sleep(900);
  assert.equal(await sent(), false);
  await eventually(sent);
  assert.equal((await channel.checkQueue(q)).messageCount, 1);
  await db.query('UPDATE outbox SET sent_at=NULL');
  await eventually(sent);
  assert.equal((await channel.checkQueue(q)).messageCount, 2);
  const worker = await NestFactory.createApplicationContext(WorkerModule.register(config), {
    logger: false,
    abortOnError: false,
  });
  let running = true;
  cleanups.push(async () => {
    if (running) await worker.close();
  });
  const read = () => http.get('/me/timeline').set(patientA.headers);
  await eventually(async () => (await read().expect(200)).body.length === 1);
  const p = await patient();
  const join = () => http.post('/waiting-room/join').set(p.headers).expect(201);
  const ticket = (await join()).body;
  assert.equal((await join()).body.ticketId, ticket.ticketId);
  const slotA = await slot(a, '2099-01-01T10:00:00Z'),
    slotB = await slot(b, '2099-01-01T10:00:00Z');
  const match = (doc: typeof a, slotId: string) =>
    http.post('/waiting-room/match').set(doc.headers).send({ slotId });
  const matches = await Promise.all([match(a, slotA), match(b, slotB)]);
  assert.equal(matches.filter((x) => x.status === 201).length, 1);
  assert.ok(matches.every((x) => [201, 404, 409].includes(x.status)));
  const assigned = matches.find((x) => x.status === 201)!.body;
  assert.equal(assigned.patientId, p.id);
  assert.equal(assigned.id, ticket.ticketId);
  // Recreate the precise cross-store crash window after PG commit, before ticket removal.
  await mongo
    .collection<{
      _id: string;
      clinic: string;
      patientId: string;
      ticketId: string;
      joined: Date;
    }>('waiting')
    .insertOne({
      _id: 'north:' + p.id,
      clinic: 'north',
      patientId: p.id,
      ticketId: ticket.ticketId,
      joined: new Date(),
    });
  const winner = assigned.doctorId === a.id ? a : b;
  assert.equal((await match(winner, assigned.slotId).expect(201)).body.id, ticket.ticketId);
  assert.equal(await mongo.collection('waiting').countDocuments(), 0);
  assert.equal((await db.query('SELECT * FROM facts')).length, 2);
  await eventually(async () => (await mongo.collection('activity').countDocuments()) === 2);
  assert.equal((await read()).body.length, 1);
  await worker.close();
  running = false;
  for (let n = 0; n < 3; n++) await read().expect(503);
  assert.equal((await read().expect(503)).body.message, 'circuit_open');
  await http
    .post('/appointments/' + booked.body.id + '/cancel')
    .set(patientA.headers)
    .expect(201);
  assert.equal(
    (await http.get('/appointments/' + booked.body.id).set(patientA.headers)).body.state.status,
    'cancelled',
  );
});
