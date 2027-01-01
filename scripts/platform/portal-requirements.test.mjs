import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { discover, report, current } from './portal-requirements.mjs';

test('an entry includes shared and lazy calls, not type imports or sibling modules', () => {
  const files = new Map([
    [
      'patient/main.tsx',
      "import '../shared'; import type {X} from '../types'; import('./page');",
    ],
    ['shared.ts', "const path='/common'; api.GET(path);"],
    ['types.ts', "api.POST('/never')"],
    ['patient/page.tsx', "api.PATCH(flag ? '/a' : '/b');"],
    ['support/main.tsx', "api.POST('/other');"],
  ]);
  const result = discover('patient', files);
  assert.deepEqual(result.required, ['GET /common', 'PATCH /a', 'PATCH /b']);
  assert.deepEqual(result.unresolved, []);
});
test('computed requests, missing imports and unbounded paths cannot silently disappear', () => {
  for (const source of [
    'api.GET(userInput)',
    "api[method]('/x')",
    "createApiClient()[method]('/x')",
    "client['POST']('/x')",
    "const path='/static'; function read(path:string) { api.GET(path); }",
    'fetch(url)',
    "import('./missing')",
    'import(name)',
    "const {GET}=api; GET('/new')",
  ]) {
    assert.ok(
      discover('patient', new Map([['patient/main.tsx', source]])).unresolved.length,
      source,
    );
  }
});
test('a second reader without a fallback makes the shared operation mandatory', () => {
  const files = new Map([
    ['patient/main.tsx', "import './notifications'; api.GET('/notifications/inbox')"],
    ['patient/notifications.tsx', "api.GET('/notifications/inbox');api.GET('/notifications')"],
  ]);
  assert.deepEqual(discover('patient', files).required, [
    'GET /notifications',
    'GET /notifications/inbox',
  ]);
  files.set('patient/main.tsx', "import './notifications'");
  files.set('patient/notifications.tsx', "api.GET('/notifications/inbox')");
  assert.deepEqual(discover('patient', files).required, ['GET /notifications/inbox']);
});
test('the declared release boundary covers every portal entry and its fallbacks', () => {
  const { manifest, entries } = current();
  assert.deepEqual(manifest, JSON.parse(readFileSync('infra/web/required-api.json', 'utf8')));
  assert.ok(manifest.clinician.includes('GET /clinician/availability'));
  assert.ok(!manifest.patient.includes('GET /clinician/availability'));
  assert.ok(manifest.support.includes('POST /support/continuity/board/search'));
  assert.ok(!manifest.patient.some((x) => x.includes(' /support/')));
  assert.ok(!manifest.patient.includes('POST /continuity/board/search'));
  for (const entry of Object.values(entries)) {
    assert.deepEqual(entry.unresolved, []);
    for (const [op, legacy] of Object.entries(entry.fallbacks)) {
      assert.ok(entry.required.includes(legacy));
      assert.ok(!entry.required.includes(op));
    }
  }
});
test('one new operation holds only the affected reader even after the pin advances', () => {
  const entry = { required: ['POST /new'], fallbacks: {}, unresolved: [] };
  const old = { paths: {} };
  const next = { paths: { '/new': { post: { operationId: 'new' } } } };
  assert.deepEqual(report(entry, [], old).missing, ['POST /new']);
  assert.equal(report(entry, [], next).status, 'verify deployment');
  assert.equal(report(entry, entry.required, next).status, 'compatible');
  assert.equal(
    report({ ...entry, unresolved: ['bad'] }, entry.required, next).status,
    'unresolved',
  );
});
