// Give a Swagger reviewer a few synthetic openings after each fresh rollout.
const { setTimeout: sleep } = require('node:timers/promises');
const origin = 'http://127.0.0.1:3100';
async function post(path, data, token) {
  const res = await fetch(origin + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw Error('Unexpected preview response');
  return res.json();
}
async function seed() {
  for (let i = 0; i < 70; i++) {
    if (await fetch(origin + '/health/ready').then((r) => r.ok).catch(() => false)) break;
    await sleep(1000);
  }
  const { token, actor } = await post('/auth/token', { handle: 'doctor', password: process.env.DOCTOR_PASSWORD });
  const existing = await fetch(origin + '/slots', { headers: { Authorization: 'Bearer ' + token } });
  if (existing.ok && (await existing.json()).length) return;
  for (let i = 48; i < 52; i++) {
    const startsAt = new Date((Math.ceil(Date.now() / 1800000) + i) * 1800000).toISOString().replace('.000Z', 'Z');
    await post('/slots', { doctorId: actor.id, startsAt }, token);
  }
}
seed().catch(() => { console.error('Preview slot provisioning failed'); process.exitCode = 1; });
