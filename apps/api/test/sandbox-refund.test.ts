import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SandboxGateway } from '../src/care/checkout';
import { RequestRefundHandler, reconcileRefunds } from '../src/continuity/refunds';
import { refundBacklog } from '../src/cloud/telemetry';
import type { DataSource } from 'typeorm';
import { ServiceUnavailableException } from '@nestjs/common';
import type { Settings } from '../src/settings';

test('[OPS-001] checkout polling alone cannot accept a durable refund', async () => {
  const gateway = { enabled: true, polling: true, orchestrated: false } as SandboxGateway;
  const handler = new RequestRefundHandler({} as DataSource, gateway);
  await assert.rejects(
    handler.execute({
      actor: { id: 'manager', role: 'admin', clinic: 'north', claims: ['finance'] },
      visit: 'visit',
      retry: false,
    }),
    ServiceUnavailableException,
  );
});

test('[OPS-001 BIL-002] provider identity, retry window and idempotency bind a full sandbox refund', async () => {
  const order = {
    clinic: 'north',
    visit: 'visit',
    payment: 'pi_fixture',
    session: 'cs_test_fixture',
    attempt: 'attempt',
    cents: 8000,
    request: 'order',
    provider: null,
    recent: true,
    actor: 'manager',
    lease: 'lease',
  };
  const session = {
    id: order.session,
    status: 'complete',
    livemode: false,
    client_reference_id: order.attempt,
    payment_status: 'paid',
    payment_intent: order.payment,
    amount_total: order.cents,
    currency: 'aud',
  };
  const receipt = {
    id: 're_fixture',
    payment_intent: order.payment,
    amount: 8000,
    currency: 'aud',
    metadata: { request: order.request },
    status: 'succeeded',
  };
  let existing = false;
  const keys: string[] = [];
  class Fixture extends SandboxGateway {
    override get polling() {
      return true;
    }
  }
  const gateway = new Fixture({} as Settings);
  Object.defineProperty(gateway, 'client', {
    value: {
      checkout: { sessions: { retrieve: async () => session } },
      refunds: {
        list: async () => ({ data: existing ? [receipt] : [] }),
        retrieve: async () => receipt,
        create: async (data: unknown, opts: { idempotencyKey: string }) => {
          assert.deepEqual(data, {
            payment_intent: order.payment,
            amount: 8000,
            metadata: { request: order.request },
          });
          keys.push(opts.idempotencyKey);
          existing = true;
          throw Error('lost response');
        },
      },
    },
  });
  await assert.rejects(gateway.refund({ ...order, recent: false }));
  await assert.rejects(gateway.refund({ ...order, cents: 4000 }));
  session.livemode = true;
  await assert.rejects(gateway.refund(order));
  session.livemode = false;
  await assert.rejects(gateway.refund(order), /lost response/);
  assert.deepEqual(await gateway.refund({ ...order, recent: false }), {
    id: receipt.id,
    state: 'succeeded',
  });
  await assert.rejects(gateway.refund({ ...order, provider: 're_elsewhere' }));
  receipt.metadata.request = 'different';
  await assert.rejects(gateway.refund(order));
  assert.deepEqual(keys, [order.request]);
});

test('[OPS-001] slow refund calls overlap and a failed commit waits for the rest of the claimed batch', async () => {
  const batch = ['first', 'second', 'third'];
  const started: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  const db = {
    query: async () => batch.map((request) => ({ request })),
    transaction: async () => {
      if (++writes === 1) throw Error('private database detail');
    },
  } as unknown as DataSource;
  const work = reconcileRefunds(db, {
    async refund(order) {
      started.push(order.request);
      if (order.request !== 'first') await hold;
      return { id: 're_' + order.request, state: 'pending' };
    },
  });
  let finished = false;
  const result = assert.rejects(work, { message: 'Refund settlement unavailable' }).then(() => {
    finished = true;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  try {
    assert.deepEqual(started, batch);
    assert.equal(writes, 1);
    assert(!finished);
  } finally {
    release();
  }
  await result;
  assert.equal(writes, 3);
});

test('[OPS-001] refund gauges expose fixed aggregate labels and distinguish missing data from an empty queue', async () => {
  const db = {
    query: async () => [
      { state: 'pending', count: '2', age: '372.5', request: 'private' },
      { state: 'exception', count: '1', age: '-1' },
      { state: 'unexpected', count: '3', age: '7' },
    ],
  } as unknown as DataSource;
  assert.deepEqual(await refundBacklog(db), [
    { state: 'queued', count: 0, age: 0 },
    { state: 'pending', count: 2, age: 372.5 },
    { state: 'exception', count: 1, age: 0 },
  ]);
  await assert.rejects(
    refundBacklog({
      query: async () => {
        throw Error('unavailable');
      },
    } as unknown as DataSource),
  );
});
