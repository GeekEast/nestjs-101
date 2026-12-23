import { createApiClient } from '../src/index.js';

// Compile only. No HTTP requests are sent.
export async function schedule(patientId: string, slotId: string) {
  const client = createApiClient();
  const doctors = await client.GET('/practitioners', {
    params: { header: { 'x-clinic': 'north' } },
  });
  const slots = await client.GET('/slots', {
    params: { query: { doctorId: doctors.data?.[0]?.id } },
  });
  slots.data?.map((slot) => Date.parse(slot.startsAt));
  const result = await client.POST('/appointments', {
    params: { header: { 'x-clinic': 'north' } },
    body: { patientId, slotId },
  });
  await client.GET('/appointments', { params: { query: { limit: 10, offset: 0 } } });
  // @ts-expect-error Every booking must specify its slot.
  await client.POST('/appointments', { body: { patientId } });
  // @ts-expect-error Unsupported HTTP method.
  await client.DELETE('/appointments');
  return result.data?.id;
}
