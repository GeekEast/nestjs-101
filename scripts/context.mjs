import { execFileSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path/posix';
import { render } from './context/render.mjs';

const mode = process.argv[2] ?? '--check';
if (!['--staged', '--write', '--check'].includes(mode))
  throw new Error('Use --staged, --write or --check');
const staged = mode === '--staged';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const disk = (file) =>
  existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : undefined;
const files = staged
  ? git('ls-files', '--cached', '-z').split('\0').filter(Boolean)
  : globSync(['**/*', '.github/**/*', '.githooks/*', '.env.example'], {
      exclude: ['**/node_modules/**', '**/dist/**', '**/.git/**', '**/coverage/**'],
    }).map((file) => file.replaceAll('\\', '/'));
files.sort();
const cache = new Map();
function read(file) {
  if (!cache.has(file)) {
    const text = staged ? git('show', ':' + file).replaceAll('\r\n', '\n') : disk(file);
    if (text === undefined) throw new Error('Missing file ' + file);
    cache.set(file, text);
  }
  return cache.get(file);
}
const outputs = render({ files, read });
const known = new Set([...files, ...Object.keys(outputs)]);
const failures = [];
for (const file of known) {
  if (!file.endsWith('.md')) continue;
  const text = (outputs[file] ?? read(file)).replace(/```[\s\S]*?```/g, '');
  for (const [, url] of text.matchAll(/\]\(([^\s)]+)\)/g)) {
    if (/^[a-z]+:/i.test(url)) continue;
    const [target, anchor] = url.split('#');
    const destination = target ? path.join(path.dirname(file), target) : file;
    if (!known.has(destination) && !files.some((f) => f.startsWith(destination + '/'))) {
      failures.push(file + ' has a broken link to ' + url);
    } else if (anchor && destination.endsWith('.md')) {
      const headings = [...(outputs[destination] ?? read(destination)).matchAll(/^#+ (.+)$/gm)];
      if (
        !headings.some(
          ([, title]) =>
            title
              .toLowerCase()
              .replace(/[^\p{L}\p{N} _-]/gu, '')
              .replaceAll(' ', '-') === anchor,
        )
      )
        failures.push(file + ' has a broken heading link to ' + url);
    }
  }
}
const changed = [];
for (const [file, body] of Object.entries(outputs)) {
  const current = files.includes(file) ? read(file) : undefined;
  if (current === body) continue;
  if (mode === '--check') failures.push('Stale context: ' + file + ' (run pnpm context:sync)');
  if (staged && disk(file) !== current && disk(file) !== body)
    failures.push('Unstaged edits to ' + file + '. Review them before syncing.');
  changed.push(file);
}
if (failures.length) throw new Error(failures.join('\n'));
for (const file of changed) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, outputs[file]);
  console.log('Updated ' + file);
}
// Generate from the Git index so unrelated or partially staged source edits stay private.
if (staged && changed.length) git('add', '--', ...changed);
console.log('Context verified (' + Object.keys(outputs).length + ' generated documents).');
