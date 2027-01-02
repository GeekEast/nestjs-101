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
    poll(
      db,
      stop,
      queue,
      dev
        ? { kind: 'dev', files, reconcile: dev.billing?.reconcile }
        : { kind: 'local', files },
    ),
    dev?.billing &&
      poll(db, stop, queue, {
        kind: 'refunds',
        reconcileRefunds: dev.billing.reconcileRefunds,
      }),
  ]);
}

async function poll(
  db: DataSource,
  stop: AbortSignal,
  queue: string,
  mode:
    | { kind: 'local'; files: boolean }
    | { kind: 'dev'; files: boolean; reconcile?: Billing['reconcile'] }
    | { kind: 'refunds'; reconcileRefunds: Billing['reconcileRefunds'] },
) {
  const dev = mode.kind !== 'local';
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
        activities: refunds
          ? { reconcileRefunds: mode.reconcileRefunds }
          : {
              ...activities(db, transport.sink),
              checkFile: async () => {
                // An earlier run can leave a scheduled sweep on this queue.
                if (!mode.files) return false;
                try {
                  await processFiles(db, dev ? scanWithCurrentDefinitions : undefined);
                  return true;
                } catch {
                  throw Error('File maintenance unavailable');
                }
              },
              ...(dev && mode.reconcile ? { reconcile: mode.reconcile } : {}),
            },
        maxCachedWorkflows: refunds ? 0 : 20,
        maxConcurrentActivityTaskExecutions: refunds ? 1 : 3,
        maxConcurrentWorkflowTaskExecutions: 3,
      });
      const client = new Client({ connection });
      await worker.runUntil(async () => {
        if (refunds)
          await client.withDeadline(Date.now() + 10000, () =>
            ensureRefundReconciliation(client, queue),
          );
        else
          await client.withDeadline(Date.now() + 10000, () =>
            client.workflow.start(followUpRecalls, {
              workflowId: 'careflow-follow-ups-v1-' + queue,
              taskQueue: queue,
              workflowIdConflictPolicy: 'USE_EXISTING',
            }),
          );
        if (!refunds)
          await client.withDeadline(Date.now() + 10000, () =>
            client.workflow.start(clinicalSafetyNet, {
              workflowId: 'careflow-clinical-safety-v1-' + queue,
              taskQueue: queue,
              workflowIdConflictPolicy: 'USE_EXISTING',
            }),
          );
        if (!refunds && mode.files)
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
          if (refunds) {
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
        refunds
          ? 'Refund worker unavailable. Retrying.'
          : 'Notification worker unavailable. Retrying.',
      );
      await sleep(3000);
    } finally {
      await Promise.allSettled([connection?.close(), native?.close()]);
    }
  }
}
