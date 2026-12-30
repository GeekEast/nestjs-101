import {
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

// One shared clock drives bounded SQL claims, including sessions that predate the cutover.
// Roll the history after about an hour instead of retaining a timer event forever.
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
