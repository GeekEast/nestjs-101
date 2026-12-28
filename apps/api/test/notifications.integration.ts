import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Worker } from '@temporalio/worker';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { signal } from '../src/notifications/worker';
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
