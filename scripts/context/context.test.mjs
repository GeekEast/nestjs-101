import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ESLint } from 'eslint';
import { parse } from 'yaml';
import { generators, rules } from './render.mjs';

test('the Actions publication list matches exactly the generated pages', () => {
  const workflow = parse(readFileSync('.github/workflows/verify.yml', 'utf8'));
  const pages = workflow.env.CONTEXT_PAGES.split('\n');
  assert.deepEqual(pages.sort(), Object.keys(generators).sort());
  for (const page of pages) assert.match(page, /^docs\/[a-z-]+\/[\w-]+\.md$/);
});

function fixture(testSource, implementation = 'function admit() {}') {
  const sources = {
    'docs/domain/rules.yaml':
      'SCH-001:\n  source: impl.ts\n  rule: One wins\n  anchor: function admit',
    'impl.ts': implementation,
    'test/race.test.ts': testSource,
  };
  return { files: Object.keys(sources), read: (file) => sources[file] };
}

test('rule references follow moved source and test lines', () => {
  const result = rules(
    fixture("\ntest('[SCH-001] race', () => assert.ok(true));", '\n\nfunction admit() {}'),
  );
  assert.match(result, /impl\.ts#L3/);
  assert.match(result, /race\.test\.ts#L2/);
});

test('unknown rules, missing checks, skipped checks and ambiguous locators fail', () => {
  assert.throws(() => rules(fixture("test('[BAD-999] typo', () => {});")), /unknown rule/);
  assert.throws(() => rules(fixture('')), /needs a tagged test/);
  assert.throws(
    () => rules(fixture("test.skip('[SCH-001] skipped', () => {});")),
    /needs a tagged test/,
  );
  assert.throws(
    () =>
      rules(
        fixture(
          "test('[SCH-001] race', () => {});",
          'function admit() {}\nfunction admit() {}',
        ),
      ),
    /expected one match/,
  );
});

test('public packages are importable while cross-app, deep and relative bypasses fail', async () => {
  const eslint = new ESLint();
  const check = async (filePath, source) => {
    const [result] = await eslint.lintText(source, { filePath });
    return result.messages.map((m) => m.ruleId);
  };
  const api = 'apps/api/src/main.ts';
  assert.deepEqual(await check(api, "import '@careflow/contracts';"), []);
  for (const src of [
    "import '@careflow/worker';",
    "export * from '@careflow/contracts/src';",
    "import('../../worker/src/main');",
  ]) {
    assert.ok((await check(api, src)).includes('careflow/boundaries'), src);
  }
  assert.ok(
    (await check('packages/contracts/src/index.ts', "import 'typeorm';")).includes(
      'careflow/boundaries',
    ),
  );
  assert.ok(
    (await check('apps/api/src/appointments/domain.ts', "import '@nestjs/common';")).includes(
      'no-restricted-imports',
    ),
  );
});
