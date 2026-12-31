import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Worker } from '@temporalio/worker';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import {
  ensureReconciliation,
  ensureRefundReconciliation,
  refundQueue,
  signal,
} from '../src/notifications/worker';
import { offsets, type Change, type Notice, type Plan } from '../src/notifications/timing';
import { mailpit, envelope } from '../src/notifications/mailpit';

test(
  'Temporal replays across worker replacement, supersedes timers and ignores duplicate or stale signals',
  { timeout: 90000 },
  async (t) => {
    const env = await TestWorkflowEnvironment.createTimeSkipping();
    t.after(() => env.teardown());
    const taskQueue = randomUUID();
    const base = { clinic: 'north', appointmentId: randomUUID() };
    const events: string[] = [];
    const at = await env.currentTimeMs();
    let plan: Plan = { kind: 'booked', changedAt: at, startsAt: at + 2 * offsets.day };
    let failed = false;
    let release!: () => void;
    const delayedMail = new Promise<void>((resolve) => {
      release = resolve;
    });
    const create = () =>
      Worker.create({
        taskQueue,
        connection: env.nativeConnection,
        maxCachedWorkflows: 0,
        workflowsPath: require.resolve('../src/notifications/workflow'),
        activities: {
          plan: async () => plan,
          capture: async () => delayedMail,
          notify: async (c: Change, kind: Notice) => {
            if (!failed) {
              failed = true;
              throw Error('Simulated outage');
            }
            events.push(c.version + '-' + kind);
            return c.version === 3 ? 'slow-mail' : null;
          },
        },
      });
    const send = (version: number) => signal(env.client, { ...base, version }, taskQueue);
    const wait = async (last: string) => {
      for (let i = 0; i < 360 && events.at(-1) !== last; i++) await delay(50);
      assert.equal(events.at(-1), last);
    };
    const handle = env.client.workflow.getHandle('appointment-north-' + base.appointmentId);
    await (
      await create()
    ).runUntil(async () => {
      await send(1);
      await send(1);
      await wait('1-booked');
      await env.sleep(offsets.day + 3000);
      await wait('1-day');
    });
    await (
      await create()
    ).runUntil(async () => {
      const now = await env.currentTimeMs();
      plan = { kind: 'rescheduled', changedAt: now, startsAt: now + 3 * offsets.day };
      await send(2);
      await send(1);
      await send(2);
      await wait('2-rescheduled');
      await handle.result();
      assert.deepEqual(events, ['1-booked', '1-day', '2-rescheduled', '2-day', '2-soon']);
      const booked = await env.currentTimeMs();
      plan = { kind: 'booked', changedAt: booked, startsAt: booked + offsets.soon };
      await send(3);
      await wait('3-booked');
      plan = { ...plan, kind: 'cancelled' };
      await send(4);
      await wait('4-cancelled');
      release();
      await handle.result();
      assert.deepEqual(events.slice(-2), ['3-booked', '4-cancelled']);
    });
  },
);
test('real Mailpit can resolve an ambiguous acknowledgement by receipt tag', async () => {
  const id = randomUUID();
  assert.equal(await mailpit.found(id), false);
  await mailpit.send(envelope(id, randomUUID(), 'booked', new Date()));
  assert.equal(await mailpit.found(id), true);
});

test(
  '[BIL-006] duplicate startup shares the original checkout history across a worker upgrade',
  { timeout: 65000 },
  async (t) => {
    const env = await TestWorkflowEnvironment.createTimeSkipping();
    t.after(() => env.teardown());
    const taskQueue = 'billing-' + randomUUID();
    let calls = 0;
    const create = (workflowsPath: string) =>
      Worker.create({
        taskQueue,
        maxCachedWorkflows: 0,
        connection: env.nativeConnection,
        workflowsPath,
        activities: {
          reconcile: async () => {
            if (++calls === 1) throw Error('Synthetic scan outage');
          },
        },
      });
    const [a, b] = await Promise.all([
      ensureReconciliation(env.client, taskQueue),
      ensureReconciliation(env.client, taskQueue),
    ]);
    assert.equal((await a.describe()).runId, (await b.describe()).runId);
    const until = async (min: number) => {
      for (let i = 0; i < 50 && calls < min; i++) {
        await env.sleep(1000);
        await delay(50);
      }
      assert(calls >= min);
    };
    await (await create(require.resolve('./checkout-v1.fixture'))).runUntil(() => until(2));
    const n = calls;
    await env.sleep(1000);
    assert.equal(calls, n);
    await (
      await create(require.resolve('../src/notifications/workflow'))
    ).runUntil(() => until(n + 1));
    await a.terminate('Synthetic exercise complete');
  },
);

test(
  '[BIL-006 OPS-001] slow refund scans and an activity failure leave the checkout clock running',
  { timeout: 75000 },
  async (t) => {
    const env = await TestWorkflowEnvironment.createTimeSkipping();
    t.after(() => env.teardown());
    const queue = 'billing-' + randomUUID();
    const options = {
      connection: env.nativeConnection,
      maxCachedWorkflows: 0,
      workflowsPath: require.resolve('../src/notifications/workflow'),
    };
    let checkouts = 0,
      refunds = 0;
    let release!: () => void;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const checkout = await Worker.create({
      ...options,
      taskQueue: queue,
      activities: {
        reconcile: async () => {
          checkouts++;
        },
      },
    });
    const refund = await Worker.create({
      ...options,
      taskQueue: refundQueue(queue),
      maxConcurrentActivityTaskExecutions: 1,
      activities: {
        reconcileRefunds: async () => {
          if (++refunds === 1) {
            await slow;
            throw Error('Synthetic settlement interruption');
          }
        },
      },
    });
    const [first, second] = await Promise.all([
      ensureRefundReconciliation(env.client, queue),
      ensureRefundReconciliation(env.client, queue),
    ]);
    assert.equal((await first.describe()).runId, (await second.describe()).runId);
    const running = await ensureReconciliation(env.client, queue);
    await checkout.runUntil(() =>
      refund.runUntil(async () => {
        try {
          for (let i = 0; i < 25 && (checkouts < 2 || refunds < 1); i++) {
            await env.sleep(1000);
            await delay(50);
          }
          assert(checkouts >= 2);
          assert.equal(refunds, 1);
        } finally {
          release();
        }
        for (let i = 0; i < 30 && refunds < 2; i++) {
          await env.sleep(1000);
          await delay(50);
        }
        assert(refunds >= 2);
        const events = (await first.fetchHistory()).events ?? [];
        const activity = events.find(
          (e) => e.activityTaskScheduledEventAttributes,
        )?.activityTaskScheduledEventAttributes;
        assert.equal(Number(activity?.startToCloseTimeout?.seconds), 30);
        assert.equal(Number(activity?.scheduleToCloseTimeout?.seconds), 45);
        assert.equal(activity?.retryPolicy?.maximumAttempts, 1);
        assert(events.some((e) => e.activityTaskFailedEventAttributes));
        await first.terminate('Synthetic exercise complete');
        await running.terminate('Synthetic exercise complete');
      }),
    );
  },
);
