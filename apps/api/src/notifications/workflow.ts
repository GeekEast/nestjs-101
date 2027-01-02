import {
  ActivityFailure,
  isCancellation,
  continueAsNew,
  sleep,
  condition,
  defineSignal,
  proxyActivities,
  setHandler,
} from '@temporalio/workflow';
import { offsets, type Change, type Notice } from './timing';
import type { activities } from './activities';

export const changed = defineSignal<[number]>('appointmentChanged');
const { plan, notify, capture, recalls } = proxyActivities<ReturnType<typeof activities>>({
  startToCloseTimeout: '12s',
  retry: { initialInterval: '1s', maximumInterval: '1m' },
});

// One execution per appointment. Signals can be duplicated or arrive out of order.
// An old signal arriving after closure may start again. SQL still fences every effect.
export async function appointmentNotifications(key: Omit<Change, 'version'>) {
  let requested = 0;
  setHandler(changed, (version) => {
    requested = Math.max(requested, version);
  });
  await condition(() => requested > 0);
  let pending = 0;
  let failure: unknown;
  let handled = 0;
  while (true) {
    // Keep accepting changes even when the previous version's email sink is offline.
    if (handled === requested) {
      await condition(() => pending === 0 || requested > handled);
      if (handled === requested) {
        if (failure) throw failure;
        return;
      }
    }
    const change = { ...key, version: requested };
    handled = change.version;
    const current = await plan(change);
    if (!current || handled !== requested) continue;
    async function emit(kind: Notice) {
      const receipt = await notify(change, kind);
      if (receipt) {
        pending++;
        void capture(receipt).then(
          () => {
            pending--;
          },
          (error) => {
            failure = error;
            pending--;
          },
        );
      }
    }
    await emit(current.kind);
    if (current.kind === 'cancelled') continue;
    for (const kind of ['day', 'soon'] as const) {
      const deadline = current.startsAt - offsets[kind];
      if (current.changedAt >= deadline) continue;
      const delay = deadline - Date.now();
      if (
        handled !== requested ||
        (delay > 0 && (await condition(() => requested > handled, delay)))
      )
        break;
      await emit(kind);
    }
  }
}

// The database is the durable work list. No patient details enter workflow history.
export async function followUpRecalls(): Promise<void> {
  // Keep a Mailpit outage from holding up new inbox reminders. The next scan
  // reconciles pending and interrupted sends using the same tagged receipt.
  const email = proxyActivities<Pick<ReturnType<typeof activities>, 'capture'>>({
    startToCloseTimeout: '12s',
    retry: { maximumAttempts: 1 },
  });
  for (let tick = 0; tick < 360; tick++) {
    const pending = await recalls();
    await Promise.allSettled(pending.map((id) => email.capture(id)));
    await sleep('1m');
  }
  await continueAsNew<typeof followUpRecalls>();
}

// Independent of mail delivery and appointment reminders. Recover missed ticks
// from current SQL state without replaying deliveries to a previous owner.
export async function clinicalSafetyNet(): Promise<void> {
  const { checkClinicalWork } = proxyActivities<
    Pick<ReturnType<typeof activities>, 'checkClinicalWork'>
  >({
    startToCloseTimeout: '12s',
    scheduleToCloseTimeout: '40s',
    retry: { maximumAttempts: 2 },
  });
  for (let scan = 0; scan < 360; scan++) {
    try {
      await checkClinicalWork();
    } catch (error) {
      if (isCancellation(error) || !(error instanceof ActivityFailure)) throw error;
    }
    await sleep('1m');
  }
  await continueAsNew<typeof clinicalSafetyNet>();
}

// Only the local files lab starts this sweep. No bytes, names or IDs in Temporal.
export async function clinicalFileChecks(): Promise<void> {
  const { checkFile } = proxyActivities<{ checkFile(): Promise<boolean> }>({
    startToCloseTimeout: '16s',
    scheduleToCloseTimeout: '35s',
    retry: { maximumAttempts: 2 },
  });
  for (let tick = 0; tick < 360; tick++) {
    try {
      if (!(await checkFile())) return;
    } catch (error) {
      if (isCancellation(error) || !(error instanceof ActivityFailure)) throw error;
    }
    await sleep('5s');
  }
  await continueAsNew<typeof clinicalFileChecks>();
}

// Preserve the original workflow, activity name and timer sequence for running histories.
// The activity implementation now claims only checkout sessions.
export async function sandboxReconciliation(): Promise<void> {
  const { reconcile } = proxyActivities<{ reconcile(): Promise<void> }>({
    startToCloseTimeout: '15s',
    retry: { initialInterval: '2s', maximumInterval: '30s' },
  });
  for (let batch = 0; batch < 360; batch++) {
    await reconcile();
    await sleep('10s');
  }
  await continueAsNew<typeof sandboxReconciliation>();
}

// A separate clock keeps provider lag and failures off the checkout critical path.
// Three concurrent orders each make at most three serial 6s Stripe calls. Allow
// 12s extra for SQL and scheduling within the two-minute lease.
export async function sandboxRefundReconciliation(): Promise<void> {
  const { reconcileRefunds } = proxyActivities<{ reconcileRefunds(): Promise<void> }>({
    startToCloseTimeout: '30s',
    scheduleToCloseTimeout: '45s',
    retry: { maximumAttempts: 1 },
  });
  for (let batch = 0; batch < 360; batch++) {
    try {
      await reconcileRefunds();
    } catch (error) {
      // After a worker loss a later scan can recover only expired SQL leases.
      if (isCancellation(error) || !(error instanceof ActivityFailure)) throw error;
    }
    await sleep('10s');
  }
  await continueAsNew<typeof sandboxRefundReconciliation>();
}
