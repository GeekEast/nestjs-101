import { readFileSync } from 'node:fs';
import { privateMailpit } from './mailpit';
import { Client, Connection } from '@temporalio/client';
import { bundleWorkflowCode, NativeConnection, Worker } from '@temporalio/worker';
import { setTimeout as sleep } from 'node:timers/promises';
import type { DataSource } from 'typeorm';
import { processFiles, scanWithCurrentDefinitions } from '../clinical-files/scanner';
import { activities } from './activities';
import { forward } from './bridge';
import {
  appointmentNotifications,
  changed,
  followUpRecalls,
  clinicalSafetyNet,
  clinicalFileChecks,
  sandboxReconciliation,
  sandboxRefundReconciliation,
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

// Previous API releases only poll the original queue. They cannot take new
// workflow tasks, even while the two deployments overlap or during rollback.
export const refundQueue = (queue: string) => queue + '-refunds';

export function ensureRefundReconciliation(client: Client, queue: string) {
  return client.workflow.start(sandboxRefundReconciliation, {
    workflowId: 'careflow-stripe-refunds-v1',
    taskQueue: refundQueue(queue),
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

type Billing = {
  reconcile(): Promise<void>;
  reconcileRefunds(): Promise<void>;
};

// Share the deterministic workflow bundle across pollers and certificate renewals.
let bundle: ReturnType<typeof bundleWorkflowCode> | undefined;
function workflows() {
  return (bundle ??= bundleWorkflowCode({ workflowsPath: require.resolve('./workflow') }).catch(
    (error) => {
      bundle = undefined;
      throw error;
    },
  ));
}

export async function serve(
  db: DataSource,
  stop: AbortSignal,
  queue = taskQueue,
  dev?: { billing: Billing | undefined },
  files = false,
) {
  await Promise.all([
    files && !dev && serveFiles(db, stop, queue),
    poll(
      db,
      stop,
      queue,
      dev ? { kind: 'dev', reconcile: dev.billing?.reconcile } : { kind: 'local' },
    ),
    dev?.billing &&
      poll(db, stop, queue, {
        kind: 'refunds',
        reconcileRefunds: dev.billing.reconcileRefunds,
      }),
  ]);
}

// A distinct queue and workflow ID avoid redirecting pending activities from older releases.
export function serveFiles(
  db: DataSource,
  stop: AbortSignal,
  queue: string,
  dev?: { heartbeat(): void },
) {
  return poll(db, stop, queue + '-files', { kind: 'files', dev });
}

async function poll(
  db: DataSource,
  stop: AbortSignal,
  queue: string,
  mode:
    | { kind: 'local' }
    | { kind: 'files'; dev?: { heartbeat(): void } }
    | { kind: 'dev'; reconcile?: Billing['reconcile'] }
    | { kind: 'refunds'; reconcileRefunds: Billing['reconcileRefunds'] },
) {
  const files = mode.kind === 'files';
  const dev = files ? !!mode.dev : mode.kind !== 'local';
  const refunds = mode.kind === 'refunds';
  while (!stop.aborted) {
    let native: NativeConnection | undefined;
    let connection: Connection | undefined;
    try {
      const transport = dev ? devTransport() : { options: { address }, sink: undefined };
      native = await NativeConnection.connect(transport.options);
      connection = await Connection.connect(transport.options);
      const worker = await Worker.create({
        connection: native,
        taskQueue: refunds ? refundQueue(queue) : queue,
        workflowBundle: await workflows(),
        activities: files
          ? {
              async checkFile() {
                try {
                  await processFiles(db, dev ? scanWithCurrentDefinitions : undefined);
                  mode.dev?.heartbeat();
                  return true;
                } catch {
                  throw Error('File maintenance unavailable');
                }
              },
            }
          : refunds
            ? { reconcileRefunds: mode.reconcileRefunds }
            : {
                ...activities(db, transport.sink),
                // Retire a previous shared-queue sweep without scanning in an API pod.
                checkFile: async () => false,
                ...(mode.kind === 'dev' && mode.reconcile ? { reconcile: mode.reconcile } : {}),
              },
        maxCachedWorkflows: files || refunds ? 0 : 20,
        maxConcurrentActivityTaskExecutions: files || refunds ? 1 : 3,
        maxConcurrentWorkflowTaskExecutions: 3,
      });
      const client = new Client({ connection });
      await worker.runUntil(async () => {
        if (refunds)
          await client.withDeadline(Date.now() + 10000, () =>
            ensureRefundReconciliation(client, queue),
          );
        else if (!files)
          await client.withDeadline(Date.now() + 10000, () =>
            client.workflow.start(followUpRecalls, {
              workflowId: 'careflow-follow-ups-v1-' + queue,
              taskQueue: queue,
              workflowIdConflictPolicy: 'USE_EXISTING',
            }),
          );
        if (!refunds && !files)
          await client.withDeadline(Date.now() + 10000, () =>
            client.workflow.start(clinicalSafetyNet, {
              workflowId: 'careflow-clinical-safety-v1-' + queue,
              taskQueue: queue,
              workflowIdConflictPolicy: 'USE_EXISTING',
            }),
          );
        if (files)
          await client.withDeadline(Date.now() + 10000, () =>
            client.workflow.start(clinicalFileChecks, {
              workflowId: 'careflow-files-v1-' + queue,
              taskQueue: queue,
              workflowIdConflictPolicy: 'USE_EXISTING',
            }),
          );
        if (mode.kind === 'dev' && mode.reconcile)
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
          if (refunds || files) {
            await sleep(750);
            continue;
          }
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
      console.warn(
        files
          ? 'File worker unavailable. Retrying.'
          : refunds
            ? 'Refund worker unavailable. Retrying.'
            : 'Notification worker unavailable. Retrying.',
      );
      await sleep(3000);
    } finally {
      await Promise.allSettled([connection?.close(), native?.close()]);
    }
  }
}
