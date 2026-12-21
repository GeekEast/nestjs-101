import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { connect } from 'amqplib';
import { createConnection } from 'mongoose';
import { queue } from '@careflow/contracts';
import { clinic } from './clinic';

export async function eventually(check: () => Promise<boolean>) {
  for (let n = 0; n < 80; n++) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail('Timed out waiting for projection');
}

export async function distributed(t: TestContext) {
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
