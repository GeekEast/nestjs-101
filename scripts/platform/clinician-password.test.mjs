import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHmac, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { copyClinician, copySupport } from './clinician-password.mjs';

const ctx = 'arn:aws:eks:ap-southeast-2:123456789012:cluster/careflow-sandbox';
test('clinician clipboard lookup cannot fall back from preview to Dev', async () => {
  const calls = [];
  const copied = [];
  const supplied = 'a'.repeat(64);
  const call = async (tool, args) => {
    assert.equal(tool, 'kubectl');
    assert.ok(args.includes(ctx));
    calls.push(args);
    return args.includes('exec') ? supplied : Buffer.from(supplied).toString('base64');
  };
  const copy = (v) => copied.push(v);
  await copyClinician(['dev', 'doctor'], call, ctx, copy);
  assert.ok(calls[0].includes('secret/careflow-api-synced'));
  assert.equal(calls[0].at(-1), 'jsonpath={.data.DOCTOR_PASSWORD}');
  await copyClinician(['pr-12', 'second'], call, ctx, copy);
  assert.ok(
    calls[1].includes('careflow-previews') && calls[1].includes('deployment/careflow-pr-12'),
  );
  assert.match(calls[1].at(-1), /SECOND_PASSWORD/);
  for (const args of [
    ['prod', 'doctor'],
    ['dev', 'admin'],
    ['dev', 'desk'],
    ['pr-0', 'doctor'],
    ['pr-7', 'doctor', 'extra'],
  ])
    await assert.rejects(copyClinician(args, call, ctx, copy));
  await assert.rejects(copyClinician(['dev', 'doctor'], call, 'unknown', copy));
  await assert.rejects(copyClinician(['pr-12', 'doctor'], async () => 'bad', ctx, copy));
  assert.equal(calls.length, 2);
  assert.deepEqual(copied, [supplied, supplied]);
});

test('a preview doctor override survives replacement without sharing other credentials', async () => {
  const runtime = readFileSync('infra/preview/runtime.cjs', 'utf8');
  function boot(seed, password) {
    const env = { PREVIEW_ROLE: 'api', PREVIEW_DOCTOR_PASSWORD: password };
    runInNewContext(runtime, {
      process: { env },
      require: (name) => (name === 'node:fs' ? { readFileSync: () => seed } : { createHmac }),
    });
    return env;
  }
  const value = randomUUID();
  const first = boot('a', value);
  const next = boot('b', value);
  assert.equal(first.DOCTOR_PASSWORD, value);
  assert.equal(next.DOCTOR_PASSWORD, value);
  assert.match(boot('a').DOCTOR_PASSWORD, /^[a-f0-9]{64}$/);
  assert.notEqual(boot('a').DOCTOR_PASSWORD, boot('b').DOCTOR_PASSWORD);
  for (const key of [
    'JWT_SECRET',
    'DATABASE_URL',
    'SECOND_PASSWORD',
    'ADMIN_PASSWORD',
    'DESK_PASSWORD',
  ]) {
    assert.equal(first[key], boot('a')[key]);
    assert.notEqual(first[key], next[key]);
  }
  for (const bad of ['', 'too-short', value + ' ', 'x'.repeat(129)]) {
    assert.throws(() => boot('a', bad), /Invalid preview doctor/);
  }
  const call = async (_, args) => {
    assert.ok(args.includes('careflow-previews'));
    assert.ok(args.includes('exec'));
    return first.DOCTOR_PASSWORD;
  };
  const copied = [];
  await copyClinician(['pr-18', 'doctor'], call, ctx, (v) => copied.push(v));
  await assert.rejects(copyClinician(['pr-18', 'second'], call, ctx, (v) => copied.push(v)));
  assert.deepEqual(copied, [value]);
});

test('support credentials are restricted to the selected preview and named staff keys', async () => {
  for (const handle of ['desk', 'admin']) {
    let result;
    await copySupport(
      ['pr-42', handle],
      async (tool, args) => {
        assert.equal(tool, 'kubectl');
        assert.ok(args.includes('deployment/careflow-pr-42'));
        assert.ok(args.at(-1).includes(handle.toUpperCase() + '_PASSWORD'));
        return 'a'.repeat(64);
      },
      ctx,
      (value) => (result = value),
    );
    assert.equal(result, 'a'.repeat(64));
  }
  for (const args of [
    ['dev', 'desk'],
    ['pr-0', 'desk'],
    ['pr-42', 'doctor'],
    ['pr-1', 'desk', 'more'],
  ]) {
    await assert.rejects(
      copySupport(
        args,
        () => assert.fail(),
        ctx,
        () => assert.fail(),
      ),
      /Expected/,
    );
  }
});
