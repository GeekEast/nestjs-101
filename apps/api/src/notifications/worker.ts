import { readFileSync } from 'node:fs';
import { privateMailpit } from './mailpit';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import { setTimeout as sleep } from 'node:timers/promises';
import type { DataSource } from 'typeorm';
import { activities } from './activities';
import { forward } from './bridge';
import {
  appointmentNotifications,
  changed,
  followUpRecalls,
  sandboxReconciliation,
} from './workflow';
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

export async function ensureReconciliation(client: Client, queue: string) {
  return client.workflow.start(sandboxReconciliation, {
    workflowId: 'careflow-stripe-sandbox-v1',
    taskQueue: queue,
    workflowIdConflictPolicy: 'USE_EXISTING',
  });
}

export function devTransport(
  dir = '/workflow-tls',
  host = 'careflow-temporal',
  port = 7443,
  mailPort = 8443,
) {
  const cert = readFileSync(dir + '/tls.crt'),
    key = readFileSync(dir + '/tls.key'),
    ca = readFileSync(dir + '/ca.crt');
  return {
    options: {
      address: host + ':' + port,
      tls: {
        serverRootCACertificate: ca,
        clientCertPair: { crt: cert, key },
        serverNameOverride: 'careflow-temporal',
      },
    },
    sink: privateMailpit({
      hostname: host,
      servername: 'careflow-temporal',
      port: mailPort,
      key,
      cert,
      ca,
    }),
  };
}

export async function serve(
  db: DataSource,
  stop: AbortSignal,
  queue = taskQueue,
  dev?: { reconcile?: (() => Promise<void>) | undefined },
) {
  while (!stop.aborted) {
    let native: NativeConnection | undefined;
    let connection: Connection | undefined;
    try {
      const transport = dev ? devTransport() : { options: { address }, sink: undefined };
      native = await NativeConnection.connect(transport.options);
      connection = await Connection.connect(transport.options);
      const worker = await Worker.create({
        connection: native,
        taskQueue: queue,
        workflowsPath: require.resolve('./workflow'),
        activities: {
          ...activities(db, transport.sink),
          ...(dev?.reconcile ? { reconcile: dev.reconcile } : {}),
        },
        maxCachedWorkflows: 20,
        maxConcurrentActivityTaskExecutions: 3,
        maxConcurrentWorkflowTaskExecutions: 3,
      });
      const client = new Client({ connection });
      await worker.runUntil(async () => {
        await client.withDeadline(Date.now() + 10000, () =>
          client.workflow.start(followUpRecalls, {
            workflowId: 'careflow-follow-ups-v1-' + queue,
            taskQueue: queue,
            workflowIdConflictPolicy: 'USE_EXISTING',
          }),
        );
        if (dev?.reconcile)
          await client.withDeadline(Date.now() + 10000, () =>
            ensureReconciliation(client, queue),
          );
        // Reload projected client certificates periodically without interrupting a claim.
        const renew = Date.now() + 12 * 60 * 60 * 1000;
        while (
          (!dev || Date.now() < renew) &&
          !stop.aborted &&
          worker.getState() === 'RUNNING'
        ) {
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
      await Promise.allSettled([connection?.close(), native?.close()]);
    }
  }
}
