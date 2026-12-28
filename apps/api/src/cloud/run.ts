import 'reflect-metadata';
import {
  SQSClient,
  SendMessageCommand,
  ReceiveMessageCommand,
  DeleteMessageCommand,
} from '@aws-sdk/client-sqs';
import { setTimeout as sleep } from 'node:timers/promises';
import { DataSource } from 'typeorm';
import { databaseOptions } from '../db/schema';
import { startSignals, observePool, count } from './telemetry';
import { consumeActivity, publishNext } from './delivery';

async function run() {
  const role = process.argv[2];
  const { DATABASE_URL, QUEUE_URL: QueueUrl, AWS_REGION: region } = process.env;
  if (!DATABASE_URL || !QueueUrl || !region || (role !== 'relay' && role !== 'worker'))
    throw new Error('Invalid background configuration');
  // In kind the Service DNS name differs from the emulator certificate's localhost SAN.
  const ca = process.env.CAREFLOW_EMULATOR_CA;
  const sqs = new SQSClient({
    region,
    maxAttempts: 2,
    ...(ca ? { requestHandler: { httpsAgent: { ca, servername: 'localhost' } } } : {}),
  });
  const stopSignals = startSignals(role);
  const db = await new DataSource(databaseOptions(DATABASE_URL)).initialize();
  observePool(db, role);
  const stopNotifications = new AbortController();
  const notifications =
    role === 'worker' &&
    process.env.PREVIEW_ROLE === 'worker' &&
    process.env.CAREFLOW_NOTIFICATIONS === 'local' &&
    new URL(DATABASE_URL).hostname === '127.0.0.1'
      ? import('../notifications/worker')
          .then((m) => m.serve(db, stopNotifications.signal))
          .catch(() => console.warn('Notification worker stopped'))
      : undefined;
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  const send = async (id: string) => {
    const result = await sqs.send(new SendMessageCommand({ QueueUrl, MessageBody: id }), {
      abortSignal: AbortSignal.timeout(15000),
    });
    if (!result.MessageId) throw new Error('Missing send confirmation');
  };
  try {
    while (!stopping) {
      try {
        if (role === 'relay') {
          if (!(await publishNext(db, send))) await sleep(1000);
          continue;
        }
        const { Messages } = await sqs.send(
          new ReceiveMessageCommand({ QueueUrl, WaitTimeSeconds: 10, MaxNumberOfMessages: 1 }),
          { abortSignal: AbortSignal.timeout(15000) },
        );
        for (const { Body, ReceiptHandle } of Messages ?? []) {
          if (!ReceiptHandle) continue;
          const accepted = await consumeActivity(db, Body ?? '', async () => {
            await sqs.send(new DeleteMessageCommand({ QueueUrl, ReceiptHandle }), {
              abortSignal: AbortSignal.timeout(8000),
            });
          });
          if (!accepted)
            console.warn(
              JSON.stringify({
                component: role,
                operation: 'consume',
                outcome: 'unrecognized',
              }),
            );
        }
      } catch {
        count(role === 'worker' ? 'worker_processing_failures' : 'relay_publish_failures');
        console.warn(JSON.stringify({ component: role, outcome: 'retry' }));
        await sleep(2000);
      }
    }
  } finally {
    stopNotifications.abort();
    await notifications;
    sqs.destroy();
    await stopSignals();
    await db.destroy();
  }
}

void run().catch(() => {
  console.error('Background startup failed. Check configuration and database availability.');
  process.exitCode = 1;
});
