import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDocuments, repositoryFiles } from './documents.mjs';

function scan(sources, generated) {
  return checkDocuments(
    { files: Object.keys(sources), read: (file) => sources[file] },
    generated,
  );
}

test('the scan includes hidden contributor documents and excludes ignored build dependencies', () => {
  const files = repositoryFiles();
  assert.ok(files.includes('.claude/skills/careflow-design/SKILL.md'));
  assert.ok(files.includes('.github/pull_request_template.md'));
  assert.ok(!files.some((file) => file.startsWith('node_modules/')));
});

test('resolve nested, root, directory and encoded links, duplicate headings and generated replacements', () => {
  const result = scan(
    {
      'docs/a.md':
        '# [Start](../README.md) here\n## Start here\n[local](#start-here-1)\n[map](/docs/current.md#new)\n[folder](../docs/)\n[image](<../art/a b.svg>)\n[example][ref]\n\n[ref]: ../art/a%20b.svg',
      'README.md': '[start](docs/a.md#start-here)',
      'art/a b.svg': '',
      'docs/current.md': '# Old',
    },
    { 'docs/current.md': '# New' },
  );
  assert.deepEqual(result, { documents: 3, links: 7, errors: [] });
});

test('links and headings in examples do not create obligations or satisfy real links', () => {
  const page = [
    '~~~md',
    '# Example',
    '[demo](missing.md)',
    '~~~',
    '`[example](missing.md)`',
    '[remote](https://example.org/example#title)',
    '<!-- [skip](missing.md) -->',
    '[link](#example)',
    '![plan](absent.svg)',
    '[invalid](%zz)',
    '[escape](../README.md)',
    '[broken][id]',
    '',
    '[id]: missing.md',
  ].join('\n');
  assert.deepEqual(scan({ 'README.md': page }).errors, [
    'README.md:8 missing heading: #example',
    'README.md:9 broken link: absent.svg',
    'README.md:10 invalid link encoding: %zz',
    'README.md:11 broken link: ../README.md',
    'README.md:14 broken link: missing.md',
  ]);
});
