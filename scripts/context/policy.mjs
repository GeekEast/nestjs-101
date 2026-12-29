import { execFileSync } from 'node:child_process';
import path from 'node:path/posix';
import ts from 'typescript';
import { parse } from 'yaml';
import { activeTests } from './render.mjs';

export const roadmap = 'docs/product/roadmap.md';

// The product tables are hand-written. Offline checks can verify a reference,
// but GitHub merge state and acceptance still need a reviewer.
const milestoneRows = (text) =>
  text
    .split('\n')
    .filter((line) => /^\s*\|/.test(line) && !/^\s*\|\s*(?:ID\s*\||:?-{3,})/.test(line))
    .map((line) =>
      line
        .trim()
        .slice(1)
        .replace(/\|$/, '')
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim()),
    );
export function roadmapViolations(text) {
  const failures = [];
  const seen = new Set();
  for (const row of milestoneRows(text)) {
    const [id, capability, state, scope] = row;
    if (row.length !== 4 || !/^P\d+-\d{2,}$/.test(id) || !capability || !scope)
      failures.push(roadmap + ' needs an ID, capability and scope for ' + id);
    if (seen.has(id)) failures.push(roadmap + ' repeats ' + id);
    seen.add(id);
    if (!['Proposed', 'In progress', 'Deferred', 'Implemented'].includes(state))
      failures.push(roadmap + ' has an unknown status for ' + id);
    if (
      state === 'Implemented' &&
      !/\]\(https:\/\/github\.com\/GeekEast\/nestjs-101\/pull\/[1-9]\d*\)/.test(scope ?? '')
    )
      failures.push(roadmap + ' needs a CareFlow PR link for ' + id);
  }
  if (!seen.size) failures.push(roadmap + ' needs milestone rows');
  return failures;
}

// Catch stale pins as well as copies of today's values. Allow ranges and major versions.
export function readmeViolations(markdown) {
  const failures = [];
  const runtime = /\b(?:pnpm|node(?:\.js)?)\b(?:\s+version)?[\s@:=]+v?\d+\.\d+\.\d+\b/i;
  for (const [index, line] of markdown.split('\n').entries()) {
    const location = 'README.md:' + (index + 1);
    if (runtime.test(line.replaceAll(/[`*]/g, '')))
      failures.push(
        location + ' repeats a runtime version. Link to package.json for pnpm and Node.js.',
      );
    if (/@sha256:[a-f0-9]{64}\b/i.test(line))
      failures.push(location + ' repeats an image digest. Link to compose.yaml.');
  }
  return failures;
}

export function baseSnapshot(ref = 'origin/main') {
  if (!/^[a-zA-Z0-9][\w./-]*$/.test(ref)) throw new Error('Expected a base ref');
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  const base = git('merge-base', ref, 'HEAD').trim();
  return {
    files: git('ls-tree', '-r', '--name-only', '-z', base).split('\0').filter(Boolean),
    read: (file) => git('show', base + ':' + file).replaceAll('\r\n', '\n'),
  };
}

const printer = ts.createPrinter({ removeComments: true });
const adr = /^docs\/decisions\/\d{4}-.+\.md$/;
const decision = (text) =>
  text
    .split(/^## Decision\n/m)[1]
    ?.split(/^## /m)[0]
    .trim();
const status = (text) => text.match(/^Status · (\w+)$/m)?.[1];

function normalized(repo, file) {
  const tree = ts.createSourceFile(file, repo.read(file), ts.ScriptTarget.Latest);
  return printer.printFile(tree);
}

// Compare callbacks, ignoring title changes, moved lines and comments.
function evidence(repo) {
  const bodies = new Map();
  for (const { ids, body, tree } of activeTests(repo)) {
    const code = printer.printNode(ts.EmitHint.Unspecified, body, tree);
    for (const id of ['*', ...ids]) {
      if (!bodies.has(id)) bodies.set(id, new Set());
      bodies.get(id).add(code);
    }
  }
  return bodies;
}

export function violations(before, after) {
  const failures = [];
  if (before.files.includes(roadmap)) {
    const current = after.files.includes(roadmap) ? after.read(roadmap) : '';
    const currentIds = new Set(milestoneRows(current).map(([id]) => id));
    for (const [id, , state] of milestoneRows(before.read(roadmap))) {
      if (state !== 'Proposed' && !currentIds.has(id))
        failures.push('Preserve roadmap ID ' + id);
    }
  }
  const wire = 'packages/contracts/src/index.ts';
  const wireChanged =
    before.files.includes(wire) &&
    (!after.files.includes(wire) || normalized(before, wire) !== normalized(after, wire));
  const file = 'docs/domain/rules.yaml';
  const past = parse(before.read(file));
  const current = parse(after.read(file));
  const changed = [];
  for (const [id, rule] of Object.entries(past)) {
    if (!Object.hasOwn(current, id))
      failures.push(id + ' was removed. Preserve existing rule IDs.');
    else if (current[id].rule !== rule.rule) changed.push(id);
  }
  for (const [id, rule] of Object.entries(current)) {
    if (
      !/^(apps|packages)\/[^/]+\/src\/.+\.ts$/.test(rule.source) ||
      !after.files.includes(rule.source)
    )
      failures.push(id + ' needs an enforcement site under an app or package src directory.');
  }
  if (changed.length || wireChanged) {
    const previous = evidence(before);
    const next = evidence(after);
    const hasNewTest = (id) =>
      [...(next.get(id) ?? [])].some((code) => !previous.get(id)?.has(code));
    if (wireChanged && !hasNewTest('*'))
      failures.push(
        'Wire contract changed. Update a consumer or integration compatibility test.',
      );
    for (const id of changed) {
      if (!hasNewTest(id))
        failures.push(id + ' changed. Add or update a tagged regression test for this rule.');
    }
  }

  for (const name of before.files.filter((f) => adr.test(f))) {
    const original = before.read(name);
    if (!['Accepted', 'Superseded'].includes(status(original))) continue;
    if (!after.files.includes(name)) {
      failures.push('Preserve decision history at ' + name);
      continue;
    }
    const updated = after.read(name);
    if (decision(original) !== decision(updated))
      failures.push(name + ' rewrites an accepted decision. Record a replacement ADR instead.');
    if (status(original) === 'Accepted' && status(updated) === 'Accepted') continue;
    const replacement = after.files.some(
      (candidate) =>
        candidate !== name &&
        adr.test(candidate) &&
        updated.includes('](' + path.basename(candidate) + ')') &&
        ['Accepted', 'Superseded'].includes(status(after.read(candidate))) &&
        after.read(candidate).includes('](' + path.basename(name) + ')'),
    );
    if (status(updated) !== 'Superseded' || !replacement)
      failures.push(
        name + ' needs Superseded status and reciprocal links to the replacement decision.',
      );
  }
  return failures;
}
