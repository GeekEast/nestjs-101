import { parsers } from 'prettier/plugins/markdown';
import { markdownText } from './documents.mjs';

export const roadmap = 'docs/product/roadmap.md';
const tracks = new Map([
  ['Product', /^P\d+-\d{2,}$/],
  ['Engineering', /^E\d{2,}$/],
  ['Design & UX', /^D\d{2,}$/],
]);
const states = ['Implemented', 'In progress', 'Proposed', 'Deferred'];

// Use rendered tables and links. Examples in code fences cannot replace a row
// or supply delivery evidence. Older bases had only the product tables.
function rows(text) {
  const result = [];
  let track = 'Product';
  for (const node of parsers.markdown.parse(text).children) {
    if (node.type === 'heading' && node.depth === 2) track = markdownText(node);
    if (node.type !== 'table') continue;
    const section = tracks.has(track) ? track : 'Product';
    for (const row of node.children.slice(1)) {
      const cells = row.children.map(markdownText);
      const [id, outcome, state, priority, product] = cells;
      const links = row.children.at(-1).children.filter((link) => link.type === 'link');
      result.push({ track: section, id, outcome, state, priority, product, links, cells });
    }
  }
  return result;
}

function deliveryLink(link) {
  const number = /^#([1-9]\d*)$/.exec(markdownText(link))?.[1];
  return number && link.url === 'https://github.com/GeekEast/nestjs-101/pull/' + number;
}

export function roadmapViolations(text) {
  const failures = [];
  const seen = new Set();
  const items = rows(text);
  const products = new Set(items.filter((r) => r.track === 'Product').map((r) => r.id));
  for (const { track, id, outcome, state, priority, product, links, cells } of items) {
    const isProduct = track === 'Product';
    if (
      cells.length !== (isProduct ? 4 : 6) ||
      !tracks.get(track).test(id) ||
      !outcome ||
      !cells.at(-1)
    )
      failures.push(
        roadmap + ' ' + track + ' needs an ID, outcome and scope or evidence for ' + id,
      );
    if (!isProduct) {
      if (!/^P[0-3]$/.test(priority))
        failures.push(roadmap + ' needs a priority P0 to P3 for ' + id);
      if (!products.has(product))
        failures.push(roadmap + ' needs a known product ID for ' + id);
      if (!links.some(({ url }) => url.startsWith('../')))
        failures.push(roadmap + ' needs local evidence for ' + id);
    }
    if (seen.has(id)) failures.push(roadmap + ' repeats ' + id);
    seen.add(id);
    if (!states.includes(state)) failures.push(roadmap + ' has an unknown status for ' + id);
    if (state === 'Implemented' && !links.some(deliveryLink))
      failures.push(roadmap + ' needs a CareFlow PR link for ' + id);
  }
  for (const name of tracks.keys()) {
    if (!items.some(({ track }) => track === name))
      failures.push(roadmap + ' needs ' + name + ' milestone rows');
  }
  return failures;
}

export function roadmapRemovals(before, after) {
  const currentIds = new Set(rows(after).map(({ id }) => id));
  return rows(before)
    .filter(
      ({ track, id, state }) =>
        (track !== 'Product' || state !== 'Proposed') && !currentIds.has(id),
    )
    .map(({ id }) => 'Preserve roadmap ID ' + id);
}

// Only fixed labels and counts go into the Actions summary.
export function roadmapSummary(text) {
  const items = rows(text);
  return [
    '| Roadmap | ' + states.join(' | ') + ' |',
    '|---|---:|---:|---:|---:|',
    ...Array.from(tracks.keys(), (track) => {
      const counts = states.map(
        (state) => items.filter((r) => r.track === track && r.state === state).length,
      );
      return '| ' + track + ' | ' + counts.join(' | ') + ' |';
    }),
  ].join('\n');
}
