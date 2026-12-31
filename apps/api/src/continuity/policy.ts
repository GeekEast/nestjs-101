import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RuleViolation, type Role } from '../appointments/domain';
import type { CareChange, NewItem, Kind } from './model';

const initial = {
  message: 'open',
  reception: 'open',
  task: 'assigned',
  document: 'shared',
  investigation: 'ordered',
  referral: 'draft',
  renewal: 'requested',
};
export function begin(role: Role, item: NewItem) {
  const { kind, due, assigned, medicine, medicineRevision } = item;
  const allowed: Kind[] =
    role === 'patient'
      ? ['message', 'reception', 'document', 'renewal']
      : role === 'practitioner'
        ? ['message', 'task', 'document', 'investigation', 'referral']
        : ['reception'];
  if (!allowed.includes(kind)) throw new ForbiddenException();
  if (
    (kind === 'task') !== !!assigned ||
    (kind === 'renewal') !== !!medicine ||
    !!medicine !== !!medicineRevision ||
    ['task', 'investigation', 'referral'].includes(kind) !== !!due ||
    (kind === 'document'
      ? Buffer.byteLength(item.body, 'utf8') > 16000
      : item.body.length > 4000) ||
    (due && due < '2000-01-01') ||
    item.body.includes('\0') ||
    item.title.includes('\0')
  )
    throw new BadRequestException();
  return initial[kind];
}
// A message read receipt never fulfils an explicit patient acknowledgement.
export function trackingChange(
  kind: Kind,
  state: string,
  tracking: string | null,
  role: Role,
  change: CareChange,
  late: boolean,
) {
  const { action, body } = change;
  const study = kind === 'referral' || kind === 'investigation';
  if (action === 'reviewDiscussion' && !study) throw new BadRequestException();
  if (!study) return;
  if (
    (action === 'review' || action === 'reviewDiscussion') &&
    state === 'received' &&
    role === 'practitioner'
  ) {
    return {
      state: 'reviewed',
      tracking: action === 'review' ? 'receipt' : 'requested_discussion',
      days: 2,
    };
  }
  if (
    action === 'chase' &&
    role === 'practitioner' &&
    ['sent', 'ordered'].includes(state) &&
    late
  )
    return { state, tracking: null, days: 1 };
  if (state !== 'reviewed' || !tracking) return;
  if (role === 'patient' && ['receipt', 'requested_discussion'].includes(tracking)) {
    if (action === 'acknowledge' && !body)
      return {
        state,
        tracking: tracking === 'receipt' ? 'acknowledged' : 'discussion',
        days: 1,
      };
    if (action === 'discuss') return { state, tracking: 'discussion', days: 1 };
  }
  if (role === 'practitioner') {
    if (
      action === 'contact' &&
      (tracking === 'discussion' ||
        (['receipt', 'requested_discussion'].includes(tracking) && late))
    )
      return { state, tracking: 'contacted', days: 1 };
    if (action === 'close' && ['acknowledged', 'contacted'].includes(tracking))
      return { state, tracking: 'closed', days: null };
  }
  throw new RuleViolation('transition');
}
export function progress(role: Role, kind: Kind, state: string, change: CareChange) {
  const { action, body, assigned } = change;
  if (
    (action === 'assign') !== !!assigned ||
    (body && (body.includes('\0') || body.length > 4000))
  )
    throw new BadRequestException();
  if (['reply', 'result', 'response', 'review', 'approve', 'decline'].includes(action) && !body)
    throw new BadRequestException();
  const clinician = role === 'practitioner';
  if (kind === 'message' || kind === 'reception') {
    if (state === 'open' && action === 'reply') return 'open';
    if (state === 'open' && action === 'resolve' && role !== 'patient') return 'resolved';
    if (state === 'resolved' && action === 'reopen') return 'open';
  } else if (
    kind === 'renewal' &&
    state === 'requested' &&
    role === 'patient' &&
    action === 'cancel'
  )
    return 'cancelled';
  else if (!clinician) throw new ForbiddenException();
  else if (kind === 'task' && state === 'assigned') {
    if (action === 'complete') return 'completed';
    if (action === 'assign') return 'assigned';
  } else if (kind === 'document' && state === 'shared' && action === 'review')
    return 'reviewed';
  else if (kind === 'investigation' && state === 'ordered' && action === 'result')
    return 'received';
  else if (kind === 'referral' && state === 'draft' && action === 'sent') return 'sent';
  else if (kind === 'referral' && state === 'sent' && action === 'response') return 'received';
  else if (
    (kind === 'referral' || kind === 'investigation') &&
    state === 'received' &&
    action === 'review'
  )
    return 'reviewed';
  else if (kind === 'renewal' && state === 'requested') {
    if (action === 'approve') return 'approved';
    if (action === 'decline') return 'declined';
  }
  throw new RuleViolation('transition');
}
