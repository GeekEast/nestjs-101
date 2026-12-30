import { RuleViolation } from '../appointments/domain';

export type ReturnWindow = {
  from: string;
  to: string;
  anyDoctor: boolean;
  modes: ('video' | 'in_person')[];
};
export type LinkRequest = { source: string; revision: number; acceptOutside: boolean };
export type Decision = {
  action:
    'edit' | 'withdraw' | 'reopen' | 'help' | 'decline' | 'callback' | 'unreachable' | 'review';
  reason?: 'elsewhere' | 'unneeded';
  callback?: string;
  plan?: ReturnWindow;
  revision: number;
};
export type Plan = ReturnWindow & {
  source: string;
  clinic: string;
  serviceId: string;
  doctorId: string;
  patientId: string;
  state: 'open' | 'booked' | 'completed' | 'declined' | 'withdrawn';
  revision: number;
  help: boolean;
  review: boolean;
  callback: string | null;
  booking: string | null;
};
const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Australia/Sydney',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export function localDay(date: Date) {
  return fmt.format(date);
}
export function outside(plan: ReturnWindow, date: Date) {
  const day = localDay(date);
  return day < plan.from || day > plan.to;
}
export function validateWindow(plan: ReturnWindow, today: string) {
  if (plan.from < today || plan.from > plan.to || !plan.modes.length)
    throw new RuleViolation('transition');
}
export function decide(p: Plan, change: Decision, today: string): Plan {
  if (change.revision !== p.revision) throw new RuleViolation('stale');
  const { action, callback, plan } = change;
  if (p.state !== 'open' && !(action === 'reopen' && p.state === 'declined'))
    throw new RuleViolation('transition');
  const next = { ...p, revision: p.revision + 1 };
  switch (action) {
    case 'edit':
      if (!plan) throw new RuleViolation('transition');
      validateWindow(plan, today);
      return {
        ...next,
        from: plan.from,
        to: plan.to,
        anyDoctor: plan.anyDoctor,
        modes: plan.modes,
        review: false,
        callback: null,
      };
    case 'reopen':
      if (p.state !== 'declined') throw new RuleViolation('transition');
      return { ...next, state: 'open' };
    case 'withdraw':
    case 'decline':
      return {
        ...next,
        state: action === 'withdraw' ? 'withdrawn' : 'declined',
        callback: null,
        help: false,
        review: false,
      };
    case 'help':
      return { ...next, help: true, callback: null };
    case 'review':
      return { ...next, help: false, review: true, callback: null };
    case 'callback':
    case 'unreachable':
      if (!callback || callback <= today) throw new RuleViolation('transition');
      return { ...next, help: false, callback };
  }
}
