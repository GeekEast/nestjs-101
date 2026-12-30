import { continueAsNew, proxyActivities, sleep } from '@temporalio/workflow';

// Each application database has one dedicated queue and one refresh workflow.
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
