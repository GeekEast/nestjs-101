// Only the disposable API pod sees the synthetic credentials and cookie.

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFileSync, readFileSync } from 'node:fs';
const phase = process.argv[2];
const path = '/tmp/preview-session';
const post = async (route, data) =>
  globalThis.fetch('http://127.0.0.1:3100' + route, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
const credentials = { handle: 'p_rehearsal', password: randomUUID() };
if (phase === 'retained') {
  const result = await globalThis.fetch('http://127.0.0.1:3100/auth/session', {
    headers: { cookie: readFileSync(path, 'utf8') },
  });
  assert.equal(result.status, 200);
  assert.equal((await result.json()).role, 'patient');
} else {
  const created = await post('/patients', {
    ...credentials,
    name: 'Synthetic',
    history: 'Synthetic',
  });
  assert.equal(created.status, 201);
  const login = await post('/auth/session', credentials);
  assert.equal(login.status, 201);
  writeFileSync(path, login.headers.get('set-cookie').split(';')[0], { mode: 0o600 });
}
console.log('Patient session ' + phase);
