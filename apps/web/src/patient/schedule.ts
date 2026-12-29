import { createApiClient, type components } from '@careflow/api-client';
import { catalogue, SessionChanged, type Option } from '../booking';
import type { Session } from '../portal-core/identity';

export type Slot = components['schemas']['SlotView'];
export type Doctor = components['schemas']['PractitionerView'];
export type Visit = components['schemas']['AppointmentView'];
export type Change =
  { book: Slot; option?: Option } | { cancel: Visit } | { move: Visit; to: Slot };
export const pageSize = 24;
const api = createApiClient('patient');

export { SessionChanged };

function checkAccess(response: Response) {
  if (response.status === 401 || response.status === 403) throw new SessionChanged();
}

// Both lookups must cover every page to resolve names and same-time conflicts.
async function pages<T>(read: (offset: number) => Promise<{ data?: T[]; response: Response }>) {
  const rows: T[] = [];
  for (let offset = 0; offset <= 10000; offset += 100) {
    const { data, response } = await read(offset);
    checkAccess(response);
    if (!response.ok || !Array.isArray(data)) throw Error('Invalid page');
    rows.push(...data);
    if (data.length < 100) return rows;
  }
  throw Error('Page limit reached');
}

export async function schedule(
  patient: Session,
  doctorId: string,
  offset: number,
  abort: AbortSignal,
  optionId?: string,
  moving?: Visit,
) {
  const header = { 'x-clinic': patient.clinic };
  const signal = AbortSignal.any([abort, AbortSignal.timeout(10000)]);
  const services = await catalogue('patient', patient.clinic, signal);
  const options = services?.flatMap((s) => s.options);
  const selected = moving
    ? undefined
    : (options?.find((o) => o.id === optionId) ?? options?.[0]);
  const selectedId = moving ? moving.terms?.optionId : selected?.id;
  const [doctors, visits, openings] = await Promise.all([
    pages<Doctor>((skip) =>
      api.GET('/practitioners', {
        signal,
        params: { header, query: { limit: 100, offset: skip } },
      }),
    ),
    pages<Visit>((skip) =>
      api.GET('/appointments', {
        signal,
        params: { header, query: { status: 'scheduled', limit: 100, offset: skip } },
      }),
    ),
    api.GET('/slots', {
      signal,
      params: {
        header,
        query: {
          optionId: selectedId,
          doctorId: doctorId || undefined,
          offset,
          limit: pageSize + 1,
        },
      },
    }),
  ]);
  checkAccess(openings.response);
  const slots = openings.data;
  if (!openings.response.ok || !Array.isArray(slots)) throw Error('Invalid availability');
  const directory = new Map(doctors.map((d) => [d.id, d]));
  const validTime = (row: Slot | Visit) =>
    row.clinic === patient.clinic &&
    directory.has(row.doctorId) &&
    Number.isFinite(Date.parse(row.startsAt));
  if (
    doctors.some((d) => d.clinic !== patient.clinic || d.role !== 'practitioner' || !d.name) ||
    visits.some(
      (v) =>
        !validTime(v) ||
        v.patientId !== patient.id ||
        v.status !== 'scheduled' ||
        !Number.isSafeInteger(v.version) ||
        v.version < 1,
    ) ||
    slots.some((s) => !validTime(s) || (doctorId && s.doctorId !== doctorId))
  )
    throw Error('Unexpected schedule');
  const now = Date.now();
  visits.sort((a, b) => {
    const first = Date.parse(a.startsAt),
      second = Date.parse(b.startsAt);
    return Number(first <= now) - Number(second <= now) || first - second;
  });
  const active = options?.find((o) => o.id === selectedId);
  const oldSite = moving?.terms?.location;
  const compatible =
    !oldSite ||
    (active?.mode === 'in_person' &&
      active.location.id === oldSite.id &&
      active.location.address === oldSite.address);
  const visible = (services && !selected && !moving) || !compatible ? [] : slots;
  return {
    services,
    selected,
    directory,
    visits,
    slots: visible.slice(0, pageSize),
    more: visible.length > pageSize,
  };
}

export async function changeAppointment(patient: Session, change: Change) {
  const reviewed =
    'move' in change ? change.move : 'cancel' in change ? change.cancel : undefined;
  const header = {
    'x-clinic': patient.clinic,
    'Idempotency-Key': crypto.randomUUID(),
    ...(reviewed ? { 'If-Match': '"' + reviewed.id + ':' + reviewed.version + '"' } : {}),
  };
  const signal = AbortSignal.timeout(10000);
  const { response, data, error } =
    'book' in change
      ? await api.POST('/appointments', {
          signal,
          params: { header },
          body: {
            patientId: patient.id,
            slotId: change.book.id,
            optionId: change.option?.id,
            quote: change.option?.quote,
          },
        })
      : 'move' in change
        ? await api.POST('/appointments/{id}/reschedule', {
            signal,
            params: { header, path: { id: change.move.id } },
            body: { slotId: change.to.id, expectedVersion: change.move.version },
          })
        : await api.POST('/appointments/{id}/cancel', {
            signal,
            params: { header, path: { id: change.cancel.id } },
          });
  checkAccess(response);
  if (response.status === 409 && (error as { code?: string } | undefined)?.code === 'quote')
    return 'quote';
  if ([404, 409, 412, 422].includes(response.status)) return 'conflict';
  if (
    response.status !== 201 ||
    !data ||
    data.patientId !== patient.id ||
    data.clinic !== patient.clinic ||
    ('cancel' in change
      ? data.id !== change.cancel.id || data.status !== 'cancelled'
      : data.status !== 'scheduled' ||
        data.slotId !== ('book' in change ? change.book.id : change.to.id)) ||
    ('book' in change && data.terms?.optionId !== change.option?.id) ||
    ('move' in change &&
      (data.id !== change.move.id ||
        data.doctorId !== change.move.doctorId ||
        data.version !== change.move.version + 1 ||
        Date.parse(data.startsAt) !== Date.parse(change.to.startsAt)))
  )
    throw Error('Unconfirmed change');
  return data;
}
