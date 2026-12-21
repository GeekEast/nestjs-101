import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { httpSignals, startSignals, traced, traceParent, count } from '../src/cloud/telemetry';

test('server starts a fresh trace, resumes a queued parent and exports only allowed fields', async (t) => {
  const payloads: string[] = [];
  const collector = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (chunk) => parts.push(chunk));
    req.on('end', () => {
      payloads.push(Buffer.concat(parts).toString());
      res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
    });
  });
  collector.listen(0, '127.0.0.1');
  await once(collector, 'listening');
  t.after(() => collector.close());
  const address = collector.address();
  assert.ok(address && typeof address === 'object');
  const url = 'http://127.0.0.1:' + address.port;
  process.env.CAREFLOW_TRACES_URL = url + '/v1/traces';
  process.env.CAREFLOW_METRICS_URL = url + '/v1/metrics';
  const stop = startSignals('api');
  const logs: string[] = [];
  t.mock.method(console, 'log', (s: string) => logs.push(s));
  const req = {
    path: '/appointments/private-fixture',
    method: 'POST',
    route: { path: '/appointments' },
    headers: {
      authorization: 'private-fixture',
      traceparent: '00-' + '1'.repeat(32) + '-' + '2'.repeat(16) + '-01',
    },
    body: { history: 'private-fixture' },
  } as unknown as Request;
  const res = Object.assign(new EventEmitter(), {
    statusCode: 409,
    writableFinished: true,
    getHeader: () => 'request-fixture',
  }) as unknown as Response;
  let parent: string | null = null;
  httpSignals(req, res, () => {
    parent = traceParent();
    res.emit('close');
  });
  assert.ok(parent);
  const line = JSON.parse(logs[0]);
  assert.equal(line.operation, '/appointments');
  assert.equal(line.requestId, 'request-fixture');
  assert.notEqual(line.traceId, '1'.repeat(32));
  await traced(
    'sqs.send',
    async () => {
      assert.equal(traceParent()?.split('-')[1], line.traceId);
    },
    parent,
  );
  count('inbox_duplicates');
  await stop();
  const data = payloads.join('');
  for (const key of ['sqs.send', 'http.request', 'booking_conflicts', 'inbox_duplicates'])
    assert.ok(data.includes(key), key);
  assert.ok(![...logs, ...payloads].some((item) => item.includes('private-fixture')));
});
