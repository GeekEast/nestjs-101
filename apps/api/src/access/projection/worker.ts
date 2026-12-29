import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import { synchronizePermissions } from './workflow';
import type { AuthorizationProjection } from './sync';

// One graph, worker queue and isolated Temporal service per local project.
// Worker replacement resumes the same workflow, including a pending retry.
export async function startAuthorizationWorker(
  address: string,
  projection: AuthorizationProjection,
) {
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Local Temporal required');
  const taskQueue = 'careflow-authorization-lab';
  const native = await NativeConnection.connect({ address });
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
            throw new Error('Permission sync incomplete. Check the local projection.');
          }
        },
      },
      maxConcurrentActivityTaskExecutions: 1,
      maxConcurrentWorkflowTaskExecutions: 2,
      maxCachedWorkflows: 4,
    });
    const connection = await Connection.connect({ address });
    try {
      const client = new Client({ connection });
      const handle = await client.withDeadline(Date.now() + 10000, () =>
        client.workflow.start(synchronizePermissions, {
          workflowId: 'careflow-authorization-lab-v1',
          taskQueue,
          workflowIdConflictPolicy: 'USE_EXISTING',
        }),
      );
      const running = worker.run().finally(() => native.close());
      return {
        runId: handle.firstExecutionRunId,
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
