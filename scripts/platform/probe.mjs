// Executed inside the isolated kind API pod. Never print credentials or request bodies.
import assert from 'node:assert/strict';
import { randomUUID, randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

async function call(path, body, token) {
  const res = await globalThis.fetch('http://careflow-api:3100' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: globalThis.AbortSignal.timeout(5000),
  });
  if (path === '/slots' && res.status === 409) return null;
  assert.ok(res.ok, path + ' failed with ' + res.status);
  return res.json();
}
const patient = { handle: 'p_' + randomUUID().slice(0, 8), password: randomUUID() };
await call('/patients', { ...patient, name: 'Synthetic', allergies: 'none', history: 'none' });
const login = await call('/auth/token', patient);
const doctor = await call('/auth/token', {
  handle: 'doctor',
  password: process.env.DOCTOR_PASSWORD,
});
let slot;
for (let n = 0; n < 5 && !slot; n++) {
  const startsAt = new Date((Math.ceil(Date.now() / 1800000) + randomInt(1, 500000)) * 1800000)
    .toISOString()
    .replace('.000Z', 'Z');
  slot = await call('/slots', { doctorId: doctor.actor.id, startsAt }, doctor.token);
}
assert.ok(slot);
const visit = await call(
  '/appointments',
  { patientId: login.actor.id, slotId: slot.id },
  login.token,
);
if (process.argv[2] === 'pending') {
  console.log('Booking committed during outage');
  process.exit(0);
}
for (let i = 0; i < 45; i++) {
  const events = await call('/me/timeline', undefined, login.token);
  if (events.length) {
    assert.equal(events.length, 1);
    assert.equal(events[0].appointmentId, visit.id);
    assert.equal(events[0].kind, 'booked');
    console.log('Booking reached the patient timeline through the queue');
    break;
  }
  if (i === 44) assert.fail('Timeline did not catch up');
  await sleep(1000);
}
