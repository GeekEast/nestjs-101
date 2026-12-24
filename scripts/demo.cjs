require('dotenv/config');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');

async function run() {
  const lab = process.argv[2] ?? 'postgres';
  const clinic = process.argv[3] ?? 'north';
  assert.ok(
    ['intro', 'postgres', 'secure', 'clinics', 'care', 'timeline', 'cloud'].includes(lab),
  );
  assert.ok(clinic === 'north' || clinic === 'south');
  const root = 'http://127.0.0.1:' + Number(process.env.PORT ?? 3100);
  const secured = lab !== 'postgres' && lab !== 'intro';
  const timeline = lab === 'timeline' || lab === 'cloud';
  async function call(method, path, body, token, expected = method === 'GET' ? 200 : 201) {
    const response = await fetch(root + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        'x-clinic': clinic,
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (path !== '/auth/token')
      console.log(response.status, method, path, data.code ?? data.status ?? data.id ?? '');
    assert.ok(
      [].concat(expected).includes(response.status),
      path +
        ' returned ' +
        response.status +
        ' ' +
        (data.message ?? data.code ?? '') +
        '. Check the running lab.',
    );
    return data;
  }
  const post = (...args) => call('POST', ...args);
  const get = (path, token) => call('GET', path, undefined, token);
  const login = (handle, password) => post('/auth/token', { handle, password });
  const handle = 'p_' + randomUUID().slice(0, 8);
  const password = randomUUID();
  const person = await post('/patients', {
    handle,
    password,
    name: 'Alex Demo',
    history: 'Synthetic only',
  });
  let doctorId, doctorToken, patientToken;
  if (secured) {
    const doctor = await login('doctor', process.env.DOCTOR_PASSWORD);
    doctorId = doctor.actor.id;
    doctorToken = doctor.token;
    patientToken = (await login(handle, password)).token;
  } else {
    doctorId = (
      await post('/practitioners', {
        handle: 'dr_' + handle,
        name: 'Dr Demo',
        password: randomUUID(),
        specialty: 'general',
        qualification: 'mock',
      })
    ).id;
  }
  let next = (Math.ceil(Date.now() / 1800000) + 2) * 1800000;
  async function slot() {
    for (let n = 0; n < 5; n++) {
      const startsAt = new Date(next).toISOString().replace('.000Z', 'Z');
      next += 1800000;
      const result = await post('/slots', { doctorId, startsAt }, doctorToken, [201, 409]);
      if (result.id) return result;
      next += Math.floor(Math.random() * 12000) * 1800000;
    }
    throw new Error('Could not find an unused demo slot');
  }
  const first = await slot();
  const data = { slotId: first.id, patientId: person.id };
  const appt = await post('/appointments', data, patientToken);
  await post('/appointments', data, patientToken, 409);
  if (lab === 'intro') return;
  const path = '/appointments/' + appt.id;
  const second = await slot();
  await post(path + '/reschedule', { slotId: second.id }, patientToken);
  if (!timeline && lab !== 'care') {
    await post(path + '/cancel', {}, patientToken);
    assert.equal((await get(path, patientToken)).state.status, 'cancelled');
    return;
  }
  const doctor = (suffix, data = {}) => post(path + suffix, data, doctorToken);
  const arrival = await post(path + '/check-in', { expectedVersion: 2 }, patientToken);
  await doctor('/call', arrival);
  await doctor('/start');
  await doctor('/notes', { notes: 'Example encounter. No real data.' });
  await post(path + '/prescription', {}, patientToken);
  await post(path + '/complete', {}, doctorToken, 422);
  await doctor('/prescription/decision', { decision: 'declined' });
  await doctor('/documents', { type: 'referral' });
  await doctor('/complete');
  const invoice = '/invoices/' + appt.id;
  const { token } = await login('admin', process.env.ADMIN_PASSWORD);
  await post(invoice + '/pay', { channel: 'medicare' }, token);
  assert.equal((await get(invoice, patientToken)).status, 'paid');
  if (!timeline) return;
  const pdf = await fetch(root + path + '/documents.pdf', {
    headers: { 'x-clinic': clinic, Authorization: 'Bearer ' + patientToken },
    redirect: 'error',
  });
  assert.equal(pdf.status, 200);
  console.log('Training PDF bytes', (await pdf.arrayBuffer()).byteLength);
  for (let n = 0; n < 25; n++) {
    const events = await get('/me/timeline', patientToken);
    if (events.some((e) => e.kind === 'completed' && e.appointmentId === appt.id)) break;
    if (n === 24) throw new Error('Projection did not catch up');
    await sleep(300);
  }
  if (lab === 'cloud') {
    const ticket = await post('/waiting-room/join', {}, patientToken);
    const assigned = await post('/waiting-room/match', { slotId: first.id }, doctorToken);
    if (assigned.id !== ticket.ticketId)
      console.log('A previous demo was ahead of this patient in the queue.');
  }
}
run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
