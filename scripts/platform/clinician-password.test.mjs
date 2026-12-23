import test from 'node:test';
import assert from 'node:assert/strict';
import { copyClinician } from './clinician-password.mjs';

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
