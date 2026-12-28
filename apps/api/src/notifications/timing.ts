export type Change = { clinic: string; appointmentId: string; version: number };
export type Plan = {
  kind: 'booked' | 'rescheduled' | 'cancelled';
  startsAt: number;
  changedAt: number;
};
export type Notice = Plan['kind'] | 'day' | 'soon';
export const offsets = { day: 24 * 60 * 60 * 1000, soon: 15 * 60 * 1000 };
export function due(plan: Plan, kind: Notice, now: number) {
  if (kind === 'day' || kind === 'soon') {
    const target = plan.startsAt - offsets[kind];
    const end = kind === 'day' ? plan.startsAt - offsets.soon : plan.startsAt;
    return plan.kind !== 'cancelled' && plan.changedAt < target && now >= target && now < end;
  }
  return plan.kind === kind && (kind === 'cancelled' || now < plan.startsAt);
}
