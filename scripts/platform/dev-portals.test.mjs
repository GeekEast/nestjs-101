import { test } from 'node:test';
import { URL, URLSearchParams } from 'node:url';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { selection, targetOrigin, verifyStart, verifyMember } from './dev-portals.mjs';
import { createDevFixtures } from './dev-fixtures.mjs';

const credentials = {
  issuer: 'https://unit.us.auth0.com/',
  origin: 'https://careflow-dev-web.example.ts.net',
  client: randomUUID(),
  email: 'e2e-patient@example.invalid',
  password: randomUUID(),
  north: randomUUID(),
  south: randomUUID(),
};
test('Dev portal automation has no arbitrary URLs, roles, or credential paths', () => {
  assert.deepEqual(selection(['smoke']), ['patient', 'clinician', 'support']);
  assert.deepEqual(selection(['login', 'all']), selection(['smoke']));
  for (const p of selection(['smoke'])) {
    assert.deepEqual(selection(['login', p]), [p]);
    assert.equal(
      targetOrigin(p, { ...credentials, email: 'e2e-' + p + '@example.invalid' }),
      'https://careflow-dev-' + (p === 'patient' ? 'web' : p) + '.example.ts.net',
    );
  }
  for (const args of [
    ['smoke', 'support'],
    ['login'],
    ['login', 'admin'],
    ['login', '../support'],
    ['login', 'constructor'],
    ['login', 'support', '--url'],
  ])
    assert.throws(() => selection(args));
  for (const origin of [
    'https://careflow-dev-web.example.ts.net.example.com',
    'https://careflow-dev-web.example.ts.net@remote.invalid',
    'http://careflow-dev-web.example.ts.net',
    'https://pr-1.preview.example.org',
  ])
    assert.throws(() => targetOrigin('patient', { ...credentials, origin }));
  assert.throws(() => targetOrigin('clinician', credentials));
});

test('refuse redirected credentials and primary clients before typing', () => {
  const a = credentials;
  const u = new URL('authorize', a.issuer);
  u.search = new URLSearchParams({
    scope: 'openid',
    client_id: a.client,
    connection: 'CareFlow-Dev-E2E',
    redirect_uri: a.origin + '/api/auth/oidc/callback',
    prompt: 'login',
    state: 'e2e.' + randomUUID(),
    nonce: randomUUID(),
    code_challenge: randomUUID(),
    code_challenge_method: 'S256',
    response_type: 'code',
  }).toString();
  const check = (v) => verifyStart(v, a, a.origin);
  check(u);
  for (const [k, v] of Object.entries({
    connection: 'google-oauth2',
    client_id: 'primary',
    redirect_uri: 'https://wrong.invalid',
    state: 'ordinary',
    code_challenge_method: 'plain',
    nonce: '',
    scope: 'openid email',
  })) {
    const copy = new URL(u);
    copy.searchParams.set(k, v);
    assert.throws(() => check(copy));
  }
  assert.throws(() => check(u + '&client_id=other'));
  assert.throws(() => check(u.href.replace('unit.us', 'other.us')));
  assert.throws(() => check(u.href.replace('authorize', 'other')));
});

test('a role or landing page alone cannot pass the identity check', () => {
  const a = credentials;
  const patient = {
    role: 'patient',
    id: a.north,
    clinic: 'north',
    workplaces: ['north', 'south'],
  };
  verifyMember(patient, a, 'patient', 'north');
  for (const bad of [
    { id: a.south },
    { role: 'practitioner' },
    { workplaces: ['north'] },
    { clinic: 'south' },
  ])
    assert.throws(() => verifyMember({ ...patient, ...bad }, a, 'patient', 'north'));
  assert.throws(() =>
    verifyMember({ ...patient, role: 'admin', workplaces: ['north'] }, a, 'support', 'north'),
  );
});

test('operator fixture creation only inserts, with clinic-specific patient records and no admin', async () => {
  const statements = [];
  const config = { client: randomUUID() };
  for (const key of ['patient', 'support', 'clinician']) {
    config[key] = 'auth0|' + randomUUID();
    config[key + '_north'] = randomUUID();
  }
  config.patient_south = randomUUID();
  await createDevFixtures(
    { query: async (text, args) => statements.push({ text, args }) },
    credentials.issuer,
    config,
  );
  assert.ok(
    statements.every((s) => /^INSERT INTO /.test(s.text) && !/ON CONFLICT/i.test(s.text)),
  );
  const byTable = (table) =>
    statements.filter((s) => s.text.startsWith('INSERT INTO ' + table));
  assert.deepEqual(
    byTable('members').map((s) => s.args[2]),
    ['patient', 'patient', 'practitioner', 'receptionist'],
  );
  assert.deepEqual(
    byTable('medical_records').map((s) => s.args),
    [
      ['north', config.patient_north, config.patient_north],
      ['south', config.patient_south, config.patient_north],
    ],
  );
  assert.ok(byTable('medical_records').every((s) => s.text.includes('false')));
  assert.equal(byTable('oidc_members').length, 4);
});
