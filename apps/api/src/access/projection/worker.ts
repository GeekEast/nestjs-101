import { Client, Connection } from '@temporalio/client';
import { readFileSync } from 'node:fs';
import { NativeConnection, Worker } from '@temporalio/worker';
import { synchronizePermissions } from './workflow';
import type { AuthorizationProjection } from './sync';

// Each deployment has its own queue. Only the private service uses the Dev identity.
// Worker replacement resumes the same workflow, including a pending retry.
export async function startAuthorizationWorker(
  address: string,
  projection: AuthorizationProjection,
) {
  const dev = address === 'careflow-temporal:7443';
  if (!dev && !/^127\.0\.0\.1:\d+$/.test(address))
    throw new Error('Unexpected Temporal address');
  const pem = (file: string) => readFileSync('/workflow-tls/' + file);
  const transport = {
    address,
    ...(dev && {
      tls: {
        serverRootCACertificate: pem('ca.crt'),
        clientCertPair: { crt: pem('tls.crt'), key: pem('tls.key') },
        serverNameOverride: 'careflow-temporal',
      },
    }),
  };
  const taskQueue = dev ? 'careflow-authorization-dev' : 'careflow-authorization-lab';
  const native = await NativeConnection.connect(transport);
  try {
    const worker = await Worker.create({
      connection: native,
      taskQueue,
      workflowsPath: require.resolve('./workflow'),
      activities: {
        async refreshPermissions() {
          try {
            await projection.sync();
          } catch {
            // Do not serialize database errors, graph details or request bodies into history.
            throw new Error('Permission sync incomplete. Check the projection.');
          }
        },
      },
      maxConcurrentActivityTaskExecutions: 1,
      maxConcurrentWorkflowTaskExecutions: 2,
      maxCachedWorkflows: 4,
    });
    const connection = await Connection.connect(transport);
    try {
      const client = new Client({ connection });
      const handle = await client.withDeadline(Date.now() + 10000, () =>
        client.workflow.start(synchronizePermissions, {
          workflowId: taskQueue + '-v1',
          taskQueue,
          workflowIdConflictPolicy: 'USE_EXISTING',
        }),
      );
      const running = worker.run().finally(() => native.close());
      return {
        runId: handle.firstExecutionRunId,
        running,
        async stop() {
          if (worker.getState() === 'RUNNING') worker.shutdown();
          await running;
        },
      };
    } finally {
      await connection.close();
    }
  } catch (error) {
    await native.close();
    throw error;
  }
}
