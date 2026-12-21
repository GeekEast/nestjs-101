import { SQSClient } from '@aws-sdk/client-sqs';
export const endpoint = 'http://127.0.0.1:9324';
export const localQueue = () =>
  new SQSClient({
    endpoint,
    region: 'us-east-1',
    credentials: { accessKeyId: 'synthetic', secretAccessKey: 'synthetic' },
    useQueueUrlAsEndpoint: false,
  });
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

export async function eventually(check: () => Promise<boolean>) {
  for (let n = 0; n < 80; n++) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail('Timed out waiting for projection');
}
