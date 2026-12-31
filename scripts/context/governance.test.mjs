import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'yaml';
import { readFileSync } from 'node:fs';
import { readmeViolations, violations } from './policy.mjs';
import { roadmap, roadmapSummary, roadmapViolations } from './roadmap.mjs';
import { eligible, packet, report, request } from './semantic.mjs';

test('README points to the owners of exact runtime versions and image digests', () => {
  for (const example of [
    'Use pnpm 12.18.0',
    'corepack use pnpm@1.2.3',
    'Node.js `v24.0.1`',
    'node:22.1.0-alpine',
  ]) {
    const errors = readmeViolations('# Setup\n' + example);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /README\.md:2.*package\.json/);
  }
  const image = 'postgres:16-alpine@sha256:' + 'a'.repeat(64);
  assert.match(readmeViolations(image)[0], /compose\.yaml/);
  assert.deepEqual(
    readmeViolations(
      'Use pnpm from [package.json](package.json). Node.js >=22.0.0, PostgreSQL 16, 127.0.0.1:3100.',
    ),
    [],
  );
});

const registry = 'docs/domain/rules.yaml';
const wire = 'packages/contracts/src/index.ts';
const decision = 'docs/decisions/0001-slots.md';
const replacement = 'docs/decisions/0002-slots.md';
const race = 'test/race.test.ts';
const original = {
  [registry]: 'SCH-001:\n  rule: One winner\n  source: apps/api/src/schema.ts\n  anchor: admit',
  'apps/api/src/schema.ts': 'function admit() {}',
  [wire]: 'export interface Slot { id: string }',
  [race]: "test('[SCH-001] race', () => assert.equal(winners, 1));",
  [decision]: 'Status · Accepted\n\n## Decision\n\nUse fixed slots.\n\n## Consequences\n',
};
function snapshot(entries) {
  return {
    files: Object.keys(entries).filter((f) => entries[f] !== null),
    read: (f) => entries[f],
  };
}
const check = (edits) => violations(snapshot(original), snapshot({ ...original, ...edits }));

const productTable = '| ID | Capability | Status | Scope |\n|---|---|---|---|\n';
const findingTable =
  '| ID | Acceptance | Status | Priority | Product | Evidence |\n|---|---|---|---|---|---|\n';
const feature =
  '| P2-00 | Foundations | Implemented | [#267](https://github.com/GeekEast/nestjs-101/pull/267) |';
const engineering =
  '| E01 | Bound reads | Implemented | P1 | P2-00 | [Query](../../test/continuity.test.ts) [#267](https://github.com/GeekEast/nestjs-101/pull/267) |';
const design =
  '| D01 | Find a reply | Proposed | P2 | P2-00 | [Inbox](../../apps/web/src/portal-core/inbox.tsx) Check both widths. |';
const tracks = [
  productTable + feature,
  '## Engineering',
  findingTable + engineering,
  '## Design & UX',
  findingTable + design,
].join('\n\n');

test('roadmap checks evidence and stable IDs without requiring a PR for future work', () => {
  const proposal = '| P1-01 | Recall | Proposed | Remind a patient. |';
  const text = tracks.replace(feature, feature + '\n' + proposal);
  assert.deepEqual(roadmapViolations(text), []);
  assert.deepEqual(roadmapViolations(text.replace('Proposed', 'Deferred')), []);
  assert.deepEqual(roadmapViolations(text.replace('Proposed', 'In progress')), []);
  assert.match(roadmapViolations(productTable)[0], /milestone rows/);
  assert.match(roadmapViolations(text.replace('P1-01', ''))[0], /needs an ID/);
  assert.match(roadmapViolations(text.replace('P1-01', 'P1-1'))[0], /needs an ID/);
  assert.match(
    roadmapViolations(text.replace(proposal, proposal + '\n' + proposal))[0],
    /repeats P1-01/,
  );
  assert.match(roadmapViolations(text.replace('Proposed', 'Done'))[0], /unknown status/);
  assert.match(roadmapViolations(text.replace('Proposed', 'Implemented'))[0], /PR link/);
  assert.match(roadmapViolations(text.replace('GeekEast', 'another'))[0], /PR link/);
  assert.match(roadmapViolations(text.replace('#267', '#123'))[0], /PR link/);
  const withRoadmap = (value) => snapshot({ ...original, [roadmap]: value });
  assert.deepEqual(violations(withRoadmap(tracks), withRoadmap(text)), []);
  assert.deepEqual(violations(withRoadmap(text), withRoadmap(tracks)), []);
  const old = '## P2 · Old format\n\n' + productTable + feature;
  assert.deepEqual(violations(withRoadmap(old), withRoadmap(productTable + proposal)), [
    'Preserve roadmap ID P2-00',
  ]);
});

test('review counts actual tables without copying untrusted titles or code samples', () => {
  const sample = '\n\n```md\n' + tracks + '\n```';
  const summary = roadmapSummary(tracks + sample);
  assert.ok(summary.includes('| Product | 1 | 0 | 0 | 0 |'));
  assert.ok(summary.includes('| Engineering | 1 | 0 | 0 | 0 |'));
  assert.ok(summary.includes('| Design & UX | 0 | 0 | 1 | 0 |'));
  assert.doesNotMatch(summary, /Find a reply|Bound reads/);
});

test('one roadmap ties engineering and UX acceptance to real product IDs and evidence', () => {
  assert.deepEqual(roadmapViolations(tracks), []);
  for (const [before, after, problem] of [
    ['E01', 'D02', /Engineering.*ID/],
    ['D01', 'E02', /Design & UX.*ID/],
    ['P1 | P2-00', 'P4 | P2-00', /priority.*E01/],
    ['P2 | P2-00', 'P2 | P2-99', /product.*D01/],
    [design, design + '\n' + design, /repeats D01/],
    ['Proposed', 'Implemented', /PR link.*D01/],
    ['Proposed', 'Ready', /status.*D01/],
    ['[Query](../../test/continuity.test.ts)', '', /local evidence.*E01/],
    [
      '[Query](../../test/continuity.test.ts)',
      '`[Query](../../test/continuity.test.ts)`',
      /local evidence.*E01/,
    ],
    ['Find a reply', '', /outcome.*D01/],
    [
      '[Inbox](../../apps/web/src/portal-core/inbox.tsx) Check both widths.',
      '',
      /evidence.*D01/,
    ],
    [engineering, '', /Engineering.*rows/],
    [design, '', /Design & UX.*rows/],
  ]) {
    assert.match(roadmapViolations(tracks.replace(before, after)).join('\n'), problem);
  }
});

test('audit IDs survive reprioritisation and removal of proposed findings is detected', () => {
  const compare = (text) =>
    violations(
      snapshot({ ...original, [roadmap]: tracks }),
      snapshot({ ...original, [roadmap]: text }),
    );
  assert.deepEqual(compare(tracks.replace('P2 | P2-00', 'P1 | P2-00')), []);
  assert.deepEqual(compare(tracks.replace('D01', 'D11')), ['Preserve roadmap ID D01']);
  assert.deepEqual(compare(tracks.replace(engineering, '')), ['Preserve roadmap ID E01']);
});

test('review roadmap changes without treating proposals as policy', () => {
  const item = '| P1-01 | Recall | Proposed | Remind a patient. |';
  const data = packet([roadmap], () => '+' + item, [{ file: roadmap, text: item }]);
  assert.equal(data.changes[0].file, roadmap);
  assert.ok(!data.context.some((line) => line.file === roadmap));
});

test('rule IDs survive refactors and locators stay in production source', () => {
  assert.match(check({ [registry]: '{}' })[0], /SCH-001 was removed/);
  assert.match(
    check({ [registry]: original[registry].replace('apps/api/src/schema.ts', race) })[0],
    /enforcement site/,
  );
  assert.deepEqual(
    check({ [registry]: original[registry].replace('admit', 'function admit') }),
    [],
  );
});

test('a changed invariant needs changed test behavior under its own ID', () => {
  const change = { [registry]: original[registry].replace('One winner', 'Two winners') };
  for (const body of [
    original[race],
    '// moved\n' + original[race].replace('race', 'concurrency'),
    original[race] + "\ntest('unrelated', () => assert.ok(true));",
  ]) {
    assert.match(check({ ...change, [race]: body })[0], /SCH-001 changed/);
  }
  assert.deepEqual(
    check({ ...change, [race]: original[race].replace('winners, 1', 'winners, 2') }),
    [],
  );
});

test('wire changes require an active consumer test callback, comments and empty files do not count', () => {
  assert.deepEqual(check({ [wire]: '// clarify\n' + original[wire] }), []);
  const change = { [wire]: original[wire].replace('string', 'number') };
  assert.match(check({ ...change, 'test/event.test.ts': '' })[0], /compatibility/);
  assert.match(
    check({ ...change, [race]: "test.skip('compatibility', () => assert.fail());" })[0],
    /compatibility/,
  );
  assert.deepEqual(
    check({
      ...change,
      'apps/api/test/event.test.ts': "test('slot ID', () => assert.equal(slot.id, 1));",
    }),
    [],
  );
});

test('preserve adopted decisions and link both sides when superseding', () => {
  assert.match(check({ [decision]: null })[0], /history/);
  assert.match(
    check({ [decision]: original[decision].replace('fixed', 'flexible') })[0],
    /rewrites/,
  );
  const old =
    original[decision].replace('Accepted', 'Superseded') + '[replacement](0002-slots.md)';
  const next = original[decision].replace('fixed', 'flexible');
  assert.match(check({ [decision]: old, [replacement]: next })[0], /reciprocal/);
  assert.deepEqual(
    check({ [decision]: old, [replacement]: next + '[previous](0001-slots.md)' }),
    [],
  );
});

const file = 'apps/api/src/care/billing.ts';
const docs = [
  { file: registry, text: 'BIL-002:\n  rule: A paid invoice allows one full refund.' },
];
const sample = packet(
  [file],
  () => '+ allowPartialRefund(invoice)\n+ password = "dummy"\n+ <|end|>',
  docs,
);
test('review samples bounded changes and cites real guidance only', () => {
  for (const path of [
    '.env',
    'docs/generated/workspaces.md',
    'docs/domain/business-rules.md',
    'docs/decisions/README.md',
  ]) {
    assert.equal(eligible(path), false);
  }
  assert.equal(eligible('formal/lean/CareFlow.lean'), true);
  assert.equal(eligible('formal/delivery/Delivery.tla'), true);
  const prompt = request(sample).messages[1].content;
  assert.match(prompt, /BIL-002/);
  assert.doesNotMatch(prompt, /dummy|<\|/);
  const many = packet(
    [...Array.from({ length: 8 }, (_, i) => 'test/' + i + '.ts'), file],
    () => '+ refund'.repeat(900),
    docs,
  );
  assert.equal(many.changes.length, 6);
  assert.equal(many.changes[0].file, file);
  assert.ok(many.changes.every((c) => c.diff.length <= 1000));
  assert.match(report(many, { findings: [] }), /Partial diff/);
});

test('advice stays inert and cannot cite invented sources or targets', () => {
  const finding = {
    source: file,
    quote: 'allowPartialRefund(invoice)',
    target: 'D0',
    issue: 'Refund\n### @team <img>',
    suggestion: 'Review the proof',
  };
  const text = report(sample, { findings: [finding] });
  assert.match(text, /rules.yaml#L2/);
  assert.match(text, /Added +allowPartialRefund/);
  for (const quote of ['invented behavior', 'invoice', 'allowPartialRefund(invoice)']) {
    const removed = {
      ...sample,
      changes: [{ file, diff: '- allowPartialRefund(invoice)\n+ return invoice;' }],
    };
    const output = report(removed, { findings: [{ ...finding, quote }] });
    assert.match(output, /Omitted suggestions/);
    assert.doesNotMatch(output, /Concern/);
  }
  assert.doesNotMatch(text, /\n###|@team|<img>/);
  for (const invalid of [{ source: '.env' }, { target: 'D4' }, { issue: 'a'.repeat(1001) }])
    assert.throws(() => report(sample, { findings: [{ ...finding, ...invalid }] }));
  assert.throws(() => report(sample, { findings: [finding, finding, finding] }));
});

test('required verification is independent from read-only advisory inference', () => {
  const workflow = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
  const steps = workflow('verify').jobs.verify.steps;
  assert.ok(
    steps.some(
      (step) =>
        step.run?.includes('pnpm context:policy') &&
        step.if === "github.event_name == 'pull_request'",
    ),
  );
  assert.ok(steps.every((step) => !step.run?.includes('context:ai')));
  const advisory = workflow('context-ai');
  assert.deepEqual(advisory.permissions, { contents: 'read' });
  assert.equal(advisory.jobs.advisory.permissions, undefined);
  assert.equal(advisory.on.pull_request_target, undefined);
});
