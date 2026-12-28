import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import { setTimeout as sleep } from 'node:timers/promises';
import type { DataSource } from 'typeorm';
import { activities } from './activities';
import { forward } from './bridge';
import { appointmentNotifications, changed } from './workflow';
import type { Change } from './timing';

const address = '127.0.0.1:7233';
const taskQueue = 'careflow-appointments';

export async function signal(client: Client, change: Change, queue = taskQueue) {
  const { clinic, appointmentId, version } = change;
  await client.workflow.signalWithStart(appointmentNotifications, {
    args: [{ clinic, appointmentId }],
    signal: changed,
    signalArgs: [version],
    taskQueue: queue,
    workflowId: 'appointment-' + clinic + '-' + appointmentId,
  });
}

export async function serve(db: DataSource, stop: AbortSignal, queue = taskQueue) {
  while (!stop.aborted) {
    let native: NativeConnection | undefined;
    let connection: Connection | undefined;
    try {
      native = await NativeConnection.connect({ address });
      const worker = await Worker.create({
        connection: native,
        taskQueue: queue,
        workflowsPath: require.resolve('./workflow'),
        activities: activities(db),
        maxCachedWorkflows: 20,
        maxConcurrentActivityTaskExecutions: 3,
        maxConcurrentWorkflowTaskExecutions: 3,
      });
      connection = await Connection.connect({ address });
      const client = new Client({ connection });
      await worker.runUntil(async () => {
        while (!stop.aborted && worker.getState() === 'RUNNING') {
          try {
            if (
              !(await forward(db, (change) =>
                client.withDeadline(Date.now() + 10000, () => signal(client, change, queue)),
              ))
            )
              await sleep(750);
          } catch {
            console.warn('Notification relay will retry');
            await sleep(2000);
          }
        }
      });
    } catch {
      console.warn('Notification worker unavailable. Retrying.');
      await sleep(3000);
    } finally {
      await connection?.close();
      await native?.close();
    }
  }
}
