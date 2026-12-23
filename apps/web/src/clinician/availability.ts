import { createApiClient, type components } from '@careflow/api-client';
import type { Clinic } from '../patient/identity';
import { SessionChanged } from '../patient/schedule';

export type Entry = components['schemas']['ScheduleEntry'];
export type Edit = components['schemas']['RangeInput'] | { id: string };
const api = createApiClient('clinician');
const path = '/clinician/availability';
const params = (clinic: Clinic) => ({ header: { 'x-clinic': clinic } });
function check(status: number) {
  if (status === 401 || status === 403) throw new SessionChanged();
}
export async function week(clinic: Clinic, from: string, signal: AbortSignal) {
  const { data, response } = await api.GET(path, {
    params: { ...params(clinic), query: { from } },
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  check(response.status);
  if (
    !response.ok ||
    !Array.isArray(data) ||
    data.some(
      (s) =>
        !s.id ||
        !Number.isFinite(Date.parse(s.startsAt)) ||
        (s.patientName !== null && typeof s.patientName !== 'string'),
    )
  )
    throw Error('Invalid schedule');
  return data;
}
export async function change(clinic: Clinic, edit: Edit) {
  const signal = AbortSignal.timeout(10000);
  const { response } =
    'id' in edit
      ? await api.DELETE('/clinician/availability/{id}', {
          params: { ...params(clinic), path: edit },
          signal,
        })
      : await api.POST(path, { params: params(clinic), body: edit, signal });
  check(response.status);
  if (response.status === 409 || response.status === 404) return 'conflict';
  if (response.status === 422 || response.status === 400) return 'invalid';
  if (response.status !== ('id' in edit ? 204 : 201)) throw Error('Unconfirmed change');
  return 'saved';
}
