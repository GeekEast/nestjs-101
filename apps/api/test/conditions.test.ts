import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conditions, tag } from '../src/appointments/conditions';
import { oidcSettings, portalOrigin } from '../src/settings';
import { randomUUID } from 'node:crypto';

test('reject ambiguous headers and only accept bounded request identifiers', () => {
  const valid = tag({ id: randomUUID(), version: 1 });
  for (const v of ['*', 'W/' + valid, valid + ',' + valid, ''])
    assert.throws(() => conditions(undefined, v));
  for (const v of ['', 'a,b', 'a b', 'a'.repeat(129)]) assert.throws(() => conditions(v));
  assert.equal(conditions('abc', valid).match, valid);
});
test('OIDC is opt-in and never uses preview hosts or cloud cleartext', () => {
  const env = {
    CAREFLOW_OIDC_ISSUER: 'https://training.au.auth0.com/',
    CAREFLOW_OIDC_CLIENT_ID: randomUUID(),
    CAREFLOW_OIDC_CLIENT_SECRET: randomUUID(),
    CAREFLOW_OIDC_ORIGIN: 'https://careflow-dev-web.example.ts.net',
  };
  assert.equal(oidcSettings(env, 'cloud')?.signup, false);
  assert.equal(oidcSettings(env, 'cloud')?.google, false);
  assert.throws(() => oidcSettings({ ...env, CAREFLOW_OIDC_GOOGLE: 'yes' }, 'cloud'));
  assert.throws(() => oidcSettings({ CAREFLOW_OIDC_PATIENT_SIGNUP: 'true' }, 'cloud'));
  assert.throws(() =>
    oidcSettings(
      { ...env, CAREFLOW_OIDC_PATIENT_SIGNUP: 'true', PREVIEW_HOST: 'example.invalid' },
      'cloud',
    ),
  );
  assert.equal(oidcSettings({}, 'cloud'), undefined);
  assert.throws(() => oidcSettings({ ...env, PREVIEW_ROLE: 'api' }, 'cloud'));
  assert.throws(() => oidcSettings({ ...env, CAREFLOW_OIDC_CLIENT_SECRET: '' }, 'cloud'));
  assert.throws(() =>
    oidcSettings({ ...env, CAREFLOW_OIDC_ISSUER: 'http://127.0.0.1:3100/' }, 'cloud'),
  );
});

test('hosted login uses only the selected private host and preserves the local loopback lab', () => {
  const base = 'https://careflow-dev-web.example.ts.net';
  for (const [portal, host] of [
    ['patient', 'web'],
    ['clinician', 'clinician'],
    ['support', 'support'],
  ]) {
    assert.equal(
      portalOrigin(base, portal),
      'https://careflow-dev-' + host + '.example.ts.net',
    );
    assert.equal(portalOrigin('http://127.0.0.1:5173', portal), 'http://127.0.0.1:5173');
  }
  assert.throws(() => portalOrigin(base, 'support.invalid'));
});
