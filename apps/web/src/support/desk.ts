import { useQuery } from '@tanstack/react-query';
import { createApiClient, type components } from '@careflow/api-client';
import { createContext, useContext, useEffect, useState } from 'react';
import type { Clinic, Session } from '../portal-core/identity';
import { SessionChanged } from '../booking';

type Schema = components['schemas'];
export type Member = Schema['DeskMember'];
export type Visit = Schema['DeskVisit'];
export type Opening = Schema['DeskOpening'];
export type Schedule = Schema['DeskSchedule'];
export type Message = Schema['DeskMessage'];
export type Page = 'Today' | 'Schedule' | 'Patients' | 'Billing' | 'Activity' | 'Access';
export type Task =
  | { kind: 'book'; patient?: Member; opening?: Opening; date?: string }
  | { kind: 'move' | 'arrive' | 'cancel' | 'review' | 'resolve' | 'refund'; visit: Visit }
  | { kind: 'retry'; visit: Visit; message: Message };
export interface Context {
  member: Session;
  recheck: () => void;
  checking: boolean;
  begin: (task: Task) => void;
  patient: (p: Member) => void;
  visit: (v: Visit) => void;
  refresh: () => void;
}
export const SupportContext = createContext<Context | null>(null);
export const useDesk = () => useContext(SupportContext)!;
const api = createApiClient('support');
function params(clinic: Clinic) {
  return { header: { 'x-clinic': clinic, 'x-careflow-portal': 'support' as const } };
}
const timeout = (s: AbortSignal) => AbortSignal.any([s, AbortSignal.timeout(12000)]);
const read = {
  day: (c: Clinic, date: string, s: AbortSignal) =>
    api.GET('/support/day', { params: { ...params(c), query: { date } }, signal: timeout(s) }),
  patients: (c: Clinic, text: string, s: AbortSignal) =>
    api.POST('/support/patients/search', {
      params: params(c),
      body: { text },
      signal: timeout(s),
    }),
  patient: (c: Clinic, id: string, s: AbortSignal) =>
    api.GET('/support/patients/{id}', {
      params: { ...params(c), path: { id } },
      signal: timeout(s),
    }),
  invoices: (c: Clinic, _: string, s: AbortSignal) =>
    api.GET('/support/invoices', { params: params(c), signal: timeout(s) }),
  staff: (c: Clinic, _: string, s: AbortSignal) =>
    api.GET('/support/staff', { params: params(c), signal: timeout(s) }),
  activity: (c: Clinic, _: string, s: AbortSignal) =>
    api.GET('/support/activity', { params: params(c), signal: timeout(s) }),
};
type Result<K extends keyof typeof read> = NonNullable<
  Awaited<ReturnType<(typeof read)[K]>>['data']
>;
export function useRead<K extends keyof typeof read>(
  name: K,
  value = '',
  enabled = true,
  delay = 0,
) {
  const { member, checking } = useDesk();
  // The first empty search is ready immediately. Debounce subsequent typing.
  const [settled, setSettled] = useState('');
  useEffect(() => {
    if (!delay || !enabled) return;
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [delay, value, enabled]);
  const ready = enabled && (!delay || settled === value);
  const { data, isError } = useQuery({
    queryKey: ['support', name, value],
    enabled: ready && !checking,
    // Never retain a patient search or detail once the last reader leaves.
    gcTime: name === 'staff' || name === 'patient' || name === 'patients' ? 0 : 60000,
    queryFn: async ({ signal }) => {
      const { response, data } = await read[name](member.clinic, value, signal);
      if ([401, 403].includes(response.status)) throw new SessionChanged();
      if (!response.ok || !data) throw Error('Could not load clinic information');
      return data as Result<K>;
    },
  });
  return { data: ready && !isError ? data : undefined, error: ready && isError };
}

export type Staff = Schema['StaffMember'];
export type Change = Schema['ChangeAccessInput']['action'];
export type UpdateStaff = Schema['InviteStaffInput'] | { staff: Staff; action: Change };
export async function updateStaff(c: Clinic, update: UpdateStaff) {
  const signal = AbortSignal.timeout(12000);
  const result =
    'staff' in update
      ? await api.POST('/support/staff/{id}/access', {
          params: { ...params(c), path: { id: update.staff.id } },
          body: { action: update.action, expectedRevision: update.staff.revision },
          signal,
        })
      : await api.POST('/support/staff/invite', { params: params(c), body: update, signal });
  return result.response.status;
}
export async function save(
  c: Clinic,
  task: Task,
  reason: string,
  booking?: Schema['DeskBooking'],
  slotId?: string,
) {
  const signal = AbortSignal.timeout(16000);
  const withId = (id: string) => ({ params: { ...params(c), path: { id } }, signal });
  async function send() {
    if (task.kind === 'book') {
      if (!booking) throw Error();
      return api.POST('/support/book', { params: params(c), body: booking, signal });
    }
    const { id, version: expectedVersion } = task.visit,
      opts = withId(id);
    switch (task.kind) {
      case 'move':
        if (!slotId) throw Error();
        return api.POST('/support/visits/{id}/move', {
          ...opts,
          body: { expectedVersion, reason: reason as Schema['DeskMove']['reason'], slotId },
        });
      case 'cancel':
        return api.POST('/support/visits/{id}/cancel', {
          ...opts,
          body: { expectedVersion, reason: reason as Schema['DeskCancel']['reason'] },
        });
      case 'arrive':
        return api.POST('/support/visits/{id}/check-in', {
          ...opts,
          body: { expectedVersion },
        });
      case 'review':
        return api.POST('/support/invoices/{id}/review', {
          ...opts,
          body: { reason: reason as Schema['DeskReview']['reason'] },
        });
      case 'resolve':
        return api.POST('/support/invoices/{id}/resolve', opts);
      case 'refund':
        return api.POST('/support/invoices/{id}/refund', {
          ...opts,
          body: { reason: reason as Schema['DeskRefund']['reason'] },
        });
      case 'retry':
        return api.POST('/support/messages/{id}/retry', withId(task.message.id));
    }
  }
  const { response } = await send();
  if (response.status === 401 || response.status === 403) throw new SessionChanged();
  return response.status;
}
const zone = 'Australia/Sydney';
export const localDay = (date = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(date);
export function shift(date: string, n: number) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-AU', {
    timeZone: zone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
export const dateLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('en-AU', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
export const stamp = (iso: string) => dateLabel(iso) + ' · ' + time(iso);
export const match = (p: Member, q: string) =>
  [p.name, p.handle].some((v) => v.toLowerCase().includes(q.trim().toLowerCase()));
export const due = (v: Visit) =>
  v.status === 'scheduled' && !v.arrived && Date.parse(v.startsAt) <= Date.now();
export const attention = (v: Visit) =>
  due(v) || v.messages.some((m) => m.email === 'uncertain');
export const canArrive = (v: Visit) =>
  v.terms?.mode === 'in_person' && Math.abs(Date.parse(v.startsAt) - Date.now()) < 1800000;
