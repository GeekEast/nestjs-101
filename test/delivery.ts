import { SQSClient } from '@aws-sdk/client-sqs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

// Read only the disposable container's generated keys and trust anchor. Never
// inherit a developer's AWS profile, credential files or endpoint overrides.
export function localQueue() {
  const read = (name: string) =>
    execFileSync(
      'docker',
      [
        'compose',
        '--profile',
        'labs',
        'exec',
        '-T',
        'sqs',
        'cat',
        '/home/emulator/.aws/emulator/9297/' + name,
      ],
      { encoding: 'utf8', timeout: 8000 },
    );
  const credentials = read('emulator_credentials');
  const accessKeyId = credentials.match(/aws_access_key_id\s*=\s*(\S+)/)?.[1];
  const secretAccessKey = credentials.match(/aws_secret_access_key\s*=\s*(\S+)/)?.[1];
  if (!accessKeyId || !secretAccessKey) throw new Error('Missing AWS Emulator credentials');
  return new SQSClient({
    endpoint: 'https://127.0.0.1:9297',
    region: 'us-west-2',
    credentials: { accessKeyId, secretAccessKey },
    requestHandler: { httpsAgent: { ca: read('ca.pem') } },
    useQueueUrlAsEndpoint: false,
  });
}

export async function eventually(check: () => Promise<boolean>) {
  for (let n = 0; n < 80; n++) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail('Timed out waiting for projection');
}
