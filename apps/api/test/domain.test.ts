import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Fact } from '@careflow/contracts';
import { replay, requireComplete, transition } from '../src/appointments/domain';
import { Breaker, CircuitOpen } from '../src/delivery/breaker';
import { settings } from '../src/settings';
import { currentDefinitions } from '../src/clinical-files/scanner';

test('[DOC-001] Dev requires a well-formed, current scanner version before sending bytes', () => {
  const loaded = 'ClamAV 1.5.5/28229/Sat Jan  2 06:24:49 2027\0';
  const start = Date.parse('2027-01-02T06:24:49Z');
  assert(currentDefinitions(loaded, start));
  assert(currentDefinitions(loaded, start + 7 * 86400000));
  assert(!currentDefinitions(loaded, start + 7 * 86400000 + 1));
  assert(!currentDefinitions(loaded, start - 1));
  assert(!currentDefinitions('stream: OK\0', start));
  assert(!currentDefinitions(loaded.slice(0, -1), start));
});

const booked: Fact = {
  clinic: 'north',
  appointmentId: 'a',
  patientId: 'p',
  doctorId: 'd',
  slotId: 's',
  version: 1,
  kind: 'booked',
  eventId: '1',
  at: '2030-01-01T12:00:00Z',
  startsAt: '2030-02-01T12:00:00Z',
};

test('[EVT-001] replay rejects gaps and identity changes', () => {
  const moved: Fact = { ...booked, kind: 'rescheduled', slotId: 't', eventId: '2', version: 2 };
  const started: Fact = { ...moved, kind: 'started', version: 3, eventId: '3' };
  const finished: Fact = { ...started, kind: 'completed', eventId: '4', version: 4 };
  assert.equal(replay([booked, moved, started, finished]).status, 'completed');
  assert.equal(replay([booked, moved]).slotId, 't');
  assert.throws(() => replay([booked, started]), /stale/);
  assert.throws(() => replay([booked, { ...moved, clinic: 'south' }]), /stale/);
  assert.throws(() => replay([]), /missing/);
});
test('[SCH-004] no transition out of a terminal state', () => {
  for (const terminal of ['cancelled', 'completed'] as const)
    for (const kind of ['booked', 'started', 'completed', 'rescheduled', 'cancelled'] as const)
      assert.throws(() => transition(terminal, kind), /transition/);
});
test('[CLN-002] completion requires notes and a resolved request', () => {
  assert.throws(
    () => requireComplete({ notes: '', documents: [], prescription: 'none' }),
    /incomplete/,
  );
  assert.throws(
    () => requireComplete({ notes: 'ok', documents: [], prescription: 'pending' }),
    /incomplete/,
  );
  requireComplete({ notes: 'ok', documents: [], prescription: 'declined' });
});
test('breaker admits one half-open probe, extends on failure and recovers', async () => {
  let now = 0;
  const b = new Breaker(2, 100, () => now);
  const fail = async () => {
    throw new Error('down');
  };
  const ok = async () => 1;
  await assert.rejects(b.run(fail), /down/);
  await assert.rejects(b.run(fail), /down/);
  await assert.rejects(b.run(ok), CircuitOpen);
  now += 100;
  await assert.rejects(b.run(fail), /down/);
  await assert.rejects(b.run(ok), CircuitOpen);
  now += 100;
  const probe = b.run(ok);
  await assert.rejects(b.run(ok), CircuitOpen);
  assert.equal(await probe, 1);
  assert.equal(await b.run(ok), 1);
});
test('late success from an earlier call cannot end a breaker cooldown', async () => {
  let now = 0;
  const breaker = new Breaker(1, 10, () => now);
  let finish!: () => void;
  const pending = breaker.run(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await assert.rejects(
    breaker.run(async () => {
      throw new Error('down');
    }),
    /down/,
  );
  finish();
  await pending;
  now = 9;
  await assert.rejects(
    breaker.run(async () => 1),
    CircuitOpen,
  );
  now = 10;
  assert.equal(await breaker.run(async () => 1), 1);
});

test('bad mode never falls back to anonymous access', () => {
  assert.throws(() => settings('secur', {}), /Select/);
  assert.throws(() => settings('secure', {}), /JWT_SECRET/);
  assert.throws(() => settings('postgres', { PORT: '65536' }), /PORT/);
});

test('billing defaults to simulation and refuses live, incomplete or Preview settings', () => {
  const env = {
    DATABASE_URL: 'postgres://localhost/fixture',
    JWT_SECRET: 'fixture'.repeat(5),
    DOCTOR_PASSWORD: 'unused',
    SECOND_PASSWORD: 'unused',
    ADMIN_PASSWORD: 'unused',
    DESK_PASSWORD: 'unused',
    STRIPE_SECRET_KEY: 'rk_test_fixture',
    STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
    PATIENT_ORIGIN: 'http://127.0.0.1:5173',
  };
  assert.equal(settings('care', env).stripe, undefined);
  const sandbox = { ...env, BILLING_MODE: 'stripe-sandbox' };
  assert.equal(settings('care', sandbox).stripe?.origin, env.PATIENT_ORIGIN);
  for (const invalid of [
    { BILLING_MODE: 'live' },
    { STRIPE_SECRET_KEY: 'sk_live_disabled' },
    { STRIPE_WEBHOOK_SECRET: '' },
    { PATIENT_ORIGIN: 'http://insecure.example' },
    { PATIENT_ORIGIN: 'https://example.org/path' },
    { PREVIEW_ROLE: 'api' },
  ])
    assert.throws(() => settings('care', { ...sandbox, ...invalid }));
});

test('private Stripe billing requires a restricted test credential and an HTTPS patient origin in cloud', () => {
  const env = {
    DATABASE_URL: 'postgres://localhost/fixture',
    JWT_SECRET: 'fixture'.repeat(5),
    DOCTOR_PASSWORD: 'unused',
    SECOND_PASSWORD: 'unused',
    ADMIN_PASSWORD: 'unused',
    DESK_PASSWORD: 'unused',
    BILLING_MODE: 'stripe-sandbox',
    STRIPE_SECRET_KEY: 'rk_test_fixture',
    PATIENT_ORIGIN: 'https://patient.example.org',
  };
  assert.equal(settings('cloud', env).stripe?.polling, true);
  assert.equal(settings('cloud', env).durable, false);
  const persistent = {
    ...env,
    CAREFLOW_NOTIFICATIONS: 'dev',
    DATABASE_URL: 'postgres://careflow_api@db.ap-southeast-2.rds.amazonaws.com/careflow',
  };
  assert(settings('cloud', persistent).durable);
  assert(settings('cloud', persistent).notifications);
  const files = {
    ...persistent,
    DATABASE_URL:
      'postgres://careflow_api@db.ap-southeast-2.rds.amazonaws.com:5432/careflow?sslmode=verify-full&sslrootcert=/trust/global-bundle.pem',
    CAREFLOW_FILES: 'dev',
    CAREFLOW_AUTHORIZATION: 'enforce',
    CAREFLOW_OIDC_ISSUER: 'https://training.au.auth0.com/',
    CAREFLOW_OIDC_CLIENT_ID: 'id',
    CAREFLOW_OIDC_CLIENT_SECRET: 'secret',
    CAREFLOW_OIDC_ORIGIN: 'https://careflow-dev-web.example.ts.net',
  };
  assert(settings('cloud', files).clinicalFiles);
  assert(!settings('cloud', { ...files, CAREFLOW_AUTHORIZATION: undefined }).clinicalFiles);
  assert(!settings('cloud', { ...files, CAREFLOW_FILES: 'local' }).clinicalFiles);
  assert(!settings('cloud', { ...env, CAREFLOW_FILES: 'dev' }).clinicalFiles);
  assert.throws(() => settings('cloud', { ...files, PREVIEW_ROLE: 'api' }));
  assert.throws(() => settings('care', persistent));
  assert.throws(() => settings('cloud', { ...persistent, PREVIEW_ROLE: 'api' }));
  assert.throws(() => settings('cloud', { ...env, CAREFLOW_NOTIFICATIONS: 'dev' }));
  for (const mode of [undefined, 'dual-sandbox']) {
    assert.deepEqual(
      settings('cloud', { ...env, BILLING_MODE: mode }).stripe,
      settings('cloud', env).stripe,
    );
  }
  assert.equal(settings('cloud', { ...env, BILLING_MODE: 'simulated' }).stripe, undefined);
  assert.equal(
    settings('cloud', {
      ...env,
      STRIPE_SECRET_KEY: undefined,
      BILLING_MODE: undefined,
      PREVIEW_ROLE: 'api',
    }).stripe,
    undefined,
  );
  assert.throws(() => settings('care', { ...env, BILLING_MODE: 'dual-sandbox' }));
  assert.equal(settings('cloud', env).stripe?.signingSecret, '');
  for (const invalid of [
    { STRIPE_SECRET_KEY: '' },
    { STRIPE_SECRET_KEY: 'sk_test_fixture' },
    { STRIPE_SECRET_KEY: 'rk_live_disabled' },
    { PATIENT_ORIGIN: 'http://localhost' },
    { PREVIEW_ROLE: 'api' },
  ])
    assert.throws(() => settings('cloud', { ...env, ...invalid }));
});
