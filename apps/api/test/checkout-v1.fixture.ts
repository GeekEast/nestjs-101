import { proxyActivities, sleep } from '@temporalio/workflow';

// Frozen prefix of the original combined checkout and refund workflow.
// Run it on the old queue, then hand its in-flight history to the new worker.
export async function sandboxReconciliation() {
  const { reconcile } = proxyActivities<{ reconcile(): Promise<void> }>({
    startToCloseTimeout: '15s',
    retry: { initialInterval: '2s', maximumInterval: '30s' },
  });
  await reconcile();
  await sleep('10s');
}
