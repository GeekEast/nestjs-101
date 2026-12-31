import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { checkDocuments, repositoryFiles } from './context/documents.mjs';
import path from 'node:path/posix';
import { render } from './context/render.mjs';
import { baseSnapshot, readmeViolations, violations } from './context/policy.mjs';
import { roadmap, roadmapViolations } from './context/roadmap.mjs';

const mode = process.argv[2] ?? '--check';
if (!['--write', '--check', '--policy'].includes(mode))
  throw new Error('Use --write, --check or --policy');
const files = repositoryFiles();
const cache = new Map();
function read(file) {
  if (!cache.has(file)) {
    if (!existsSync(file)) throw new Error('Missing file ' + file);
    cache.set(file, readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
  }
  return cache.get(file);
}
const outputs = render({ files, read });
const report = checkDocuments({ files, read }, outputs);
const failures = [...readmeViolations(read('README.md')), ...roadmapViolations(read(roadmap))];
if (mode === '--policy')
  failures.push(...violations(baseSnapshot(process.argv[3]), { files, read }));
failures.push(...report.errors);
const changed = [];
for (const [file, body] of Object.entries(outputs)) {
  const current = files.includes(file) ? read(file) : undefined;
  if (current === body) continue;
  if (mode !== '--write') failures.push('Stale context: ' + file + ' (run pnpm context:sync)');
  changed.push(file);
}
if (failures.length) throw new Error(failures.join('\n'));
for (const file of changed) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, outputs[file]);
  console.log('Updated ' + file);
}
console.log(
  'Context verified (' +
    Object.keys(outputs).length +
    ' generated documents, ' +
    report.documents +
    ' Markdown files, ' +
    report.links +
    ' local links).',
);
