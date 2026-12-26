import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ESLint } from 'eslint';
import { parse } from 'yaml';
import { generators, rules } from './render.mjs';

test('workspace scripts and CI use the same exact Node.js release', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  const version = manifest.engines.node;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.devEngines.runtime.version, version);
  assert.equal(process.versions.node, version);
  const workflow = parse(readFileSync('.github/workflows/verify.yml', 'utf8'));
  const setup = workflow.jobs.verify.steps.find((s) =>
    s.uses?.startsWith('actions/setup-node@'),
  );
  assert.equal(setup.with['node-version-file'], 'package.json');
  assert.equal(setup.with['node-version'], undefined);
});

test('verify only runs on open PRs and a post-merge edit cannot cancel main', () => {
  const workflow = parse(readFileSync('.github/workflows/verify.yml', 'utf8'));
  assert.ok(workflow.on.pull_request.types.includes('edited'));
  assert.equal(
    workflow.jobs.verify.if,
    "github.event_name != 'pull_request' || github.event.pull_request.state == 'open'",
  );
  assert.match(
    workflow.concurrency.group,
    /github.event.pull_request.state == 'closed' && github.run_id \|\| github.ref/,
  );
});

test('pin pulled Compose images and all inputs to the locally built AWS Emulator', () => {
  const { services } = parse(readFileSync('compose.yaml', 'utf8'));
  for (const [name, service] of Object.entries(services)) {
    if (name === 'sqs') {
      assert.equal(service.pull_policy, 'build');
      assert.equal(service.build, './infra/local/emulator');
      const dockerfile = readFileSync(service.build + '/Dockerfile', 'utf8');
      const bases = dockerfile.split(/\r?\n/).filter((line) => /^FROM /i.test(line));
      assert.ok(bases.length);
      for (const base of bases) assert.match(base, /@sha256:[a-f0-9]{64}$/);
      assert.match(dockerfile, /LTS\/aws-emulator-\d+\.\d+\.\d+-\d+-x86_64\.rpm/);
      assert.match(dockerfile, /[a-f0-9]{64} {2}\/tmp\/emulator\.rpm' \| sha256sum -c -/);
      continue;
    }
    assert.match(service.image, /@sha256:[a-f0-9]{64}$/, name);
  }
});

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
  assert.throws(
    () => rules(fixture("test('[BAD-999] typo', () => assert.fail());")),
    /unknown rule/,
  );
  assert.throws(
    () => rules(fixture("test('[SCH-001] empty', () => {});")),
    /empty tagged test/,
  );
  assert.throws(() => rules(fixture('')), /needs a tagged test/);
  assert.throws(
    () => rules(fixture("test.skip('[SCH-001] skipped', () => {});")),
    /needs a tagged test/,
  );
  assert.throws(
    () =>
      rules(
        fixture(
          "test('[SCH-001] race', () => assert.fail());",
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
  assert.deepEqual(await check('apps/web/src/main.tsx', "import '@careflow/ui';"), []);
  for (const [file, spec] of [
    ['packages/ui/src/example.tsx', '@careflow/api-client'],
    ['apps/web/src/main.tsx', '@careflow/ui/src/controls'],
    [api, '@careflow/ui'],
  ]) {
    assert.ok((await check(file, "import '" + spec + "';")).includes('careflow/boundaries'));
  }
  for (const src of [
    "import '@careflow/integration';",
    "export * from '@careflow/contracts/src';",
    "import('../../../test/cloud.test');",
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
