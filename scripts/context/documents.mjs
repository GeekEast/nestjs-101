import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import path from 'node:path/posix';
import { parsers } from 'prettier/plugins/markdown';

// Include contributor files in hidden directories and pending local edits. Ignore
// build output, deleted index entries and symlinks to files outside the checkout.
export function repositoryFiles() {
  const names = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { encoding: 'utf8' },
  );
  return names
    .split('\0')
    .filter((file) => file && lstatSync(file, { throwIfNoEntry: false })?.isFile())
    .sort();
}

export function markdownText(node) {
  if (node.type === 'html') return '';
  return node.children?.map(markdownText).join('') ?? node.value ?? '';
}

function inspect(text) {
  const anchors = new Set();
  const links = [];
  function visit(node) {
    if (node.type === 'heading') {
      const base = markdownText(node)
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N} _-]/gu, '')
        .replaceAll(' ', '-');
      let id = base;
      for (let count = 1; anchors.has(id); count++) id = base + '-' + count;
      anchors.add(id);
    }
    if (node.url && !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(node.url)) {
      links.push({ url: node.url, line: node.position.start.line });
    }
    node.children?.forEach(visit);
  }
  // Parse links, images and reference definitions without evaluating examples.
  visit(parsers.markdown.parse(text));
  return { anchors, links };
}

export function checkDocuments({ files, read }, outputs = {}) {
  const known = new Set([...files, ...Object.keys(outputs)]);
  const docs = new Map();
  for (const file of known) {
    if (/\.md$/i.test(file)) docs.set(file, inspect(outputs[file] ?? read(file)));
  }
  const errors = [];
  let count = 0;
  for (const [file, { links }] of docs) {
    for (const { url, line } of links) {
      count++;
      const location = file + ':' + line;
      const [raw, fragment = ''] = url.split('#', 2);
      let target, anchor;
      try {
        target = decodeURIComponent(raw.split('?')[0]);
        anchor = decodeURIComponent(fragment);
      } catch {
        errors.push(location + ' invalid link encoding: ' + url);
        continue;
      }
      const destination = target
        ? path
            .join(target.startsWith('/') ? '.' : path.dirname(file), target)
            .replace(/\/$/, '')
        : file;
      if (
        !known.has(destination) &&
        destination !== '.' &&
        !files.some((f) => f.startsWith(destination + '/'))
      ) {
        errors.push(location + ' broken link: ' + url);
      } else if (
        anchor &&
        docs.has(destination) &&
        !docs.get(destination).anchors.has(anchor)
      ) {
        errors.push(location + ' missing heading: ' + url);
      }
    }
  }
  return { documents: docs.size, links: count, errors };
}
