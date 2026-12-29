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
  const spec = JSON.parse(exported);
  assert.deepEqual(spec, JSON.parse(committed));
  for (const path of Object.keys(spec.paths).filter((p) => p.startsWith('/support/'))) {
    for (const method of Object.keys(spec.paths[path])) {
      const operation = spec.paths[path][method];
      const selectors = operation.parameters.filter(
        (p: { in: string; name: string }) =>
          p.in === 'header' && p.name === 'x-careflow-portal',
      );
      assert.equal(selectors.length, 1, path);
      assert.equal(selectors[0].required, true);
      assert.deepEqual(selectors[0].schema.enum, ['support']);
      assert.deepEqual(operation.security, [{ supportCookie: [] }]);
    }
  }
});
