import { continueAsNew, proxyActivities, sleep } from '@temporalio/workflow';

// A single local task queue belongs to this disposable application database.
// Workflow history contains no identities, decisions, credentials or tuples.
export async function synchronizePermissions(): Promise<void> {
  const { refreshPermissions } = proxyActivities<{ refreshPermissions(): Promise<void> }>({
    startToCloseTimeout: '30s',
    retry: { initialInterval: '1s', maximumInterval: '10s' },
  });
  for (let i = 0; i < 360; i++) {
    await refreshPermissions();
    await sleep('1s');
  }
  await continueAsNew<typeof synchronizePermissions>();
}
