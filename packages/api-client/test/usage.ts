import { createApiClient } from '../src/index.js';

export async function simulatedReview(id: string) {
  const params = { path: { id } };
  const patient = createApiClient('patient');
  const clinician = createApiClient('clinician');
  const submitted = await patient.POST('/appointments/{id}/prescription', { params });
  if (submitted.data?.prescription === 'pending') {
    const decision = await clinician.POST('/appointments/{id}/prescription/decision', {
      params,
      body: { decision: 'declined' },
    });
    return decision.data?.prescription;
  }
}

// Compile only. No HTTP requests are sent.
export async function billing() {
  const client = createApiClient('patient');
  const header = { 'x-clinic': 'north' } as const;
  const { data } = await client.GET('/invoices', { params: { header, query: { limit: 8 } } });
  const invoice = data?.find((row) => row.status === 'pending');
  if (!invoice) return;
  const params = { header, path: { id: invoice.appointmentId } };
  await client.POST('/invoices/{id}/simulate-payment', { params, body: { channel: 'card' } });
  await client.POST('/invoices/{id}/simulate-payment', {
    params,
    // @ts-expect-error Patients cannot choose the invoice amount.
    body: { channel: 'card', cents: 1 },
  });
}

export async function schedule(patientId: string, slotId: string) {
  const client = createApiClient();
  const catalogue = await client.GET('/care-catalogue');
  const option = catalogue.data?.services[0]?.options[0];
  if (option) {
    const query = { optionId: option.id };
    await client.GET('/slots', { params: { query } });
    const booking = await client.POST('/appointments', {
      body: { patientId, slotId, ...query, quote: option.quote },
    });
    booking.data?.terms?.location?.address.toLowerCase();
  }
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
  if (result.data) {
    const params = { path: { id: result.data.id } };
    const intake = await client.GET('/appointments/{id}/intake', { params });
    if (intake.data)
      await client.POST('/appointments/{id}/intake', {
        params,
        body: {
          action: 'draft',
          expectedRevision: intake.data.revision,
          reason: 'Follow-up',
          symptoms: '',
          duration: '',
          allergies: '',
          medications: '',
        },
      });
    await client.POST('/appointments/{id}/reschedule', {
      params: { path: { id: result.data.id } },
      body: { slotId: 'another-slot', expectedVersion: result.data.version },
    });
  }
  // @ts-expect-error Every booking must specify its slot.
  await client.POST('/appointments', { body: { patientId } });
  // @ts-expect-error Unsupported HTTP method.
  await client.DELETE('/appointments');
  return result.data?.id;
}

// A service advertises capabilities. It does not reserve a slot.
export async function catalogue() {
  const { data } = await createApiClient('patient').GET('/care-catalogue');
  return data?.services.flatMap((service) =>
    service.options.map((option) => {
      if (option.mode === 'in_person') return option.location.timeZone;
      // @ts-expect-error Remote consultations have no physical location.
      void option.location;
      return data.organization.defaultTimeZone;
    }),
  );
}
