import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import SwaggerParser from '@apidevtools/swagger-parser';
import openapiTS, { astToString } from 'openapi-typescript';
import { format, resolveConfig } from 'prettier';
import { portals } from './ci/components.mjs';
import { targets, git as gitObject } from './platform/dev-pins.mjs';
import { checkOperations, pinnedRequirements } from './platform/dev-compatibility.mjs';

const schema = 'apps/api/openapi.json';
const client = 'packages/api-client/src/schema.ts';
const image =
  'tufin/oasdiff@sha256:f8ec0418f3eddcaa5dcc9311674b1bf26ff8d4637ba65e8f6a4d4b13d6fab211';
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

export async function validate(document) {
  // Accept only a self-contained schema before handing it to either resolver.
  JSON.stringify(document, (key, value) => {
    if (key === '$ref')
      assert.match(value, /^#\//, 'External OpenAPI references are forbidden');
    return value;
  });
  await SwaggerParser.validate(globalThis.structuredClone(document), {
    resolve: { external: false },
  });
  const ids = new Set();
  for (const [path, verbs] of Object.entries(document.paths)) {
    for (const [verb, op] of Object.entries(verbs)) {
      if (!/^(get|put|patch|post|delete|head|options|trace)$/.test(verb)) continue;
      assert.ok(
        op.operationId && !ids.has(op.operationId),
        'Missing or duplicate operationId at ' + verb + ' ' + path,
      );
      ids.add(op.operationId);
    }
  }
  assert.ok(ids.size, 'No API operations');
  return ids.size;
}

export function compare(before, after, stdio = 'inherit') {
  const work = mkdtempSync(join(tmpdir(), 'careflow-contract-'));
  try {
    writeFileSync(join(work, 'base.json'), before);
    writeFileSync(join(work, 'current.json'), after);
    execFileSync(
      'docker',
      [
        'run',
        '--rm',
        '--network',
        'none',
        '-v',
        work + ':/spec:ro',
        image,
        'breaking',
        '--fail-on',
        'ERR',
        '/spec/base.json',
        '/spec/current.json',
      ],
      { stdio },
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
// Keep local component references and security definitions intact. Check the
// methods used by this deployed reader, even when main has already moved on.
export function readerContract(portal, operations, document) {
  checkOperations(portal, operations, document);
  const paths = {};
  for (const operation of operations) {
    const [method, path] = operation.split(' ');
    const verb = method.toLowerCase();
    const source = document.paths[path];
    paths[path] ??= {};
    paths[path][verb] = source[verb];
    if (source.parameters) paths[path].parameters = source.parameters;
  }
  return { ...document, paths };
}

// Pin PRs contain no source diff. Check the actual consumer -> provider pair,
// including historical rollbacks. Only read Git data from the selected revisions.
export async function releaseContracts(target, base, head, git = gitObject, check = compare) {
  assert.ok(Object.hasOwn(targets, target));
  const readAt = (sha, file) => {
    assert.match(sha, /^[0-9a-f]{40}$/);
    return JSON.parse(git('cat-file', 'blob', sha + ':' + file));
  };
  const revision = (key) => readAt(key === target ? head : base, targets[key].file).revision;
  const provider = revision('api');
  const document = readAt(provider, schema);
  await validate(document);
  if (target === 'api') {
    const current = readAt(base, targets.api.file).revision;
    assert.match(current, /^[0-9a-f]{40}$/);
    // A historical pin can only go back within the same migration boundary.
    if (current !== provider && git('merge-base', current, provider) !== current) {
      const migrations = git('grep', '-l', 'MigrationInterface', current, '--', 'apps/api/src')
        .split('\n')
        .map((path) => path.slice(current.length + 1));
      assert.ok(migrations.includes('apps/api/src/db/schema.ts'));
      assert.equal(
        git(
          'diff',
          '--name-only',
          current,
          provider,
          '--',
          'apps/api/src/db/migrate.ts',
          ...migrations,
        ),
        '',
        'Migration boundary changed. Repair forward.',
      );
    }
  }
  for (const portal of target === 'api' ? portals : [target]) {
    const reader = revision(portal);
    const required = pinnedRequirements(git, reader, portal);
    const previous = readerContract(portal, required, readAt(reader, schema));
    const next = readerContract(portal, required, document);
    const before = JSON.stringify(previous);
    const after = JSON.stringify(next);
    if (before !== after) {
      await validate(previous);
      await validate(next);
      check(before, after);
    }
    console.log(
      portal,
      reader,
      '-> API',
      provider,
      required.length,
      'operations',
      before === after ? 'identical' : 'compatible',
    );
  }
}

function diff(ref) {
  const git = (...args) =>
    execFileSync('git', args, { encoding: 'utf8' }).replaceAll('\r\n', '\n');
  const base = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
  if (!git('ls-tree', '--name-only', base, '--', schema).trim()) {
    assert.match(
      git('show', base + ':apps/api/catalog-info.yaml'),
      /Discovery subset only/,
      'Missing API baseline',
    );
    console.log('Base predates the full contract. This change establishes the first baseline.');
    return;
  }
  const before = git('show', base + ':' + schema);
  const after = read(schema);
  if (before === after) console.log('Cloud API is unchanged.');
  else compare(before, after);
  // Read only Git data from the base. Do not let a PR redefine the supported readers.
  const candidate = JSON.parse(after);
  for (const portal of portals) {
    const { revision } = JSON.parse(git('show', base + ':' + targets[portal].file));
    assert.match(revision, /^[a-f0-9]{40}$/);
    const expected = git('show', revision + ':' + schema);
    const required = pinnedRequirements(git, revision, portal);
    const previous = readerContract(portal, required, JSON.parse(expected));
    const next = readerContract(portal, required, candidate);
    console.log(portal, revision, required.length, 'pinned requirements');
    if (expected !== after && expected !== before)
      compare(JSON.stringify(previous), JSON.stringify(next));
  }
}
async function build(write) {
  const document = JSON.parse(
    execFileSync(process.execPath, ['apps/api/dist/test/export-openapi.js'], {
      encoding: 'utf8',
    }),
  );
  const count = await validate(document);
  const data = JSON.stringify(document, null, 2) + '\n';
  const ast = await openapiTS(document, { alphabetize: true });
  const types = await format(
    '// Generated by pnpm api:generate. Edit NestJS controllers and DTOs.\n' + astToString(ast),
    { ...(await resolveConfig(client)), filepath: client },
  );
  for (const [file, content] of [
    [schema, data],
    [client, types],
  ]) {
    if (write) writeFileSync(file, content);
    else assert.ok(read(file) === content, file + ' is stale. Run pnpm api:generate.');
  }
  console.log(
    'Cloud OpenAPI verified:',
    count,
    'operations on',
    Object.keys(document.paths).length,
    'paths.',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ref = 'origin/main'] = process.argv.slice(2);
  if (command === 'diff') diff(ref);
  else if (command === 'release')
    await releaseContracts(
      ref,
      gitObject('rev-parse', 'origin/main'),
      gitObject('rev-parse', 'HEAD'),
    );
  else if (['check', 'generate'].includes(command)) await build(command === 'generate');
  else throw Error('Expected generate, check, diff or release');
}
