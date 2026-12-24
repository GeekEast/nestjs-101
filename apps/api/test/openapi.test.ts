import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The export builds the whole Nest graph, so lost decorator metadata changes the document.
test('the compiled module graph exports the committed OpenAPI contract', () => {
  const exported = execFileSync(process.execPath, [join(__dirname, 'export-openapi.js')], {
    encoding: 'utf8',
  });
  const committed = readFileSync(join(__dirname, '../../openapi.json'), 'utf8');
  assert.deepEqual(JSON.parse(exported), JSON.parse(committed));
});
