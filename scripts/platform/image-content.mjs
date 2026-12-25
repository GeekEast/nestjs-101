// Name what an image contains without its timestamps. Two builds of the same inputs get
// different digests, because every layer records when its files were written. Their files and
// their configuration can still be compared.
//
// Usage: docker export <container> | node image-content.mjs <inspect.json> <manifest-out>
// The container is created and never started, so no code of the image runs.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// The only files that differed between two builds of the same commit without a cache. Each holds
// the time at which a tool ran, and nothing reads it when the image runs.
export const volatile = [
  // pnpm writes `prunedAt` here.
  'app/node_modules/.modules.yaml',
  // pnpm writes `lastValidatedTimestamp` and file times here.
  'app/node_modules/.pnpm-workspace-state-v1.json',
  // apk logs when each package was added.
  'var/log/apk.log',
];

const field = (header, start, length) => {
  const end = header.indexOf(0, start);
  return header.toString('utf8', start, end < 0 || end > start + length ? start + length : end);
};
function number(header, start, length) {
  // A first byte with the high bit set marks a binary number. Anything else is octal text.
  if (header[start] & 0x80) {
    let value = 0n;
    for (let at = start + 1; at < start + length; at += 1)
      value = (value << 8n) | BigInt(header[at]);
    return Number(value);
  }
  const digits = field(header, start, length).trim();
  if (!/^[0-7]*$/.test(digits)) throw Error('Expected an octal number in a tar header');
  return digits ? Number.parseInt(digits, 8) : 0;
}

// Hand out exact byte counts from a stream of chunks of any size.
function reader(stream) {
  const chunks = stream[Symbol.asyncIterator]();
  let chunk = Buffer.alloc(0);
  async function pipe(size, sink) {
    while (size > 0) {
      if (chunk.length === 0) {
        const next = await chunks.next();
        if (next.done) throw Error('The archive ends inside an entry');
        chunk = next.value;
      }
      const piece = chunk.subarray(0, size);
      sink(piece);
      chunk = chunk.subarray(piece.length);
      size -= piece.length;
    }
  }
  async function take(size) {
    const pieces = [];
    await pipe(size, (piece) => pieces.push(piece));
    return Buffer.concat(pieces);
  }
  return { pipe, take };
}

const kinds = { 0: 'file', '\0': 'file', 7: 'file', 1: 'hardlink', 2: 'symlink' };
Object.assign(kinds, { 3: 'character', 4: 'block', 5: 'directory', 6: 'fifo' });
const clean = (path) => path.replace(/^(\.\/)+/, '').replace(/\/+$/, '');

// Read a tar stream and return one line per entry, sorted by path. A line holds the kind, the
// permission bits, the owner, the path and what the entry holds. It never holds a time.
export async function manifest(stream) {
  const { pipe, take } = reader(stream);
  const padding = (size) => (512 - (size % 512)) % 512;
  const entries = new Map();
  let extended = {};
  for (;;) {
    const header = await take(512);
    if (header.every((byte) => byte === 0)) break;
    const sum = number(header, 148, 8);
    let actual = 0;
    for (let at = 0; at < 512; at += 1) actual += at >= 148 && at < 156 ? 32 : header[at];
    if (sum !== actual) throw Error('A tar header has a wrong checksum');
    const flag = String.fromCharCode(header[156]);
    const size = number(header, 124, 12);

    // Entries that only describe the next entry.
    if (flag === 'x' || flag === 'g' || flag === 'L' || flag === 'K') {
      const data = await take(size);
      await take(padding(size));
      if (flag === 'L') extended.path = data.toString('utf8').replace(/\0+$/, '');
      if (flag === 'K') extended.linkpath = data.toString('utf8').replace(/\0+$/, '');
      if (flag === 'x')
        for (let at = 0; at < data.length;) {
          const space = data.indexOf(32, at);
          const length = Number(data.toString('utf8', at, space));
          if (!Number.isSafeInteger(length) || length < 1)
            throw Error('Broken extended header');
          const record = data.toString('utf8', space + 1, at + length - 1);
          const equals = record.indexOf('=');
          extended[record.slice(0, equals)] = record.slice(equals + 1);
          at += length;
        }
      continue;
    }

    const kind = kinds[flag];
    if (!kind) throw Error('Unknown tar entry type ' + JSON.stringify(flag));
    const prefix = field(header, 257, 5) === 'ustar' ? field(header, 345, 155) : '';
    const path = clean(extended.path ?? (prefix ? prefix + '/' : '') + field(header, 0, 100));
    const link = extended.linkpath ?? field(header, 157, 100);
    const length = extended.size === undefined ? size : Number(extended.size);
    const owner =
      (extended.uid ?? number(header, 108, 8)) + ':' + (extended.gid ?? number(header, 116, 8));
    const attributes = Object.keys(extended)
      .filter((key) => key.startsWith('SCHILY.xattr.'))
      .sort()
      .map((key) => key + '=' + Buffer.from(extended[key]).toString('base64'));
    extended = {};

    let holds;
    if (kind === 'file') {
      const hash = createHash('sha256');
      await pipe(length, (piece) => hash.update(piece));
      await take(padding(length));
      holds = length + ' ' + hash.digest('hex');
    } else if (kind === 'hardlink') {
      // The same file under a second name. Which name comes first can differ between builds.
      const target = entries.get(clean(link));
      if (!target?.holds || target.kind !== 'file') throw Error('A hard link has no file');
      holds = target.holds;
    } else if (kind === 'symlink') holds = JSON.stringify(link);
    else if (kind === 'character' || kind === 'block')
      holds = number(header, 329, 8) + ',' + number(header, 337, 8);
    else holds = '';
    const shown = kind === 'hardlink' ? 'file' : kind;
    const mode = (number(header, 100, 8) & 0o7777).toString(8).padStart(4, '0');
    entries.set(path, {
      kind: shown,
      holds,
      line: [shown, mode, owner, JSON.stringify(path), holds, ...attributes]
        .join(' ')
        .trimEnd(),
    });
  }
  return [...entries.keys()].sort().map((path) => ({ path, line: entries.get(path).line }));
}

const sorted = (value) =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sorted(value[key])]),
        )
      : value;

// What `docker image inspect` reports about how the image runs, without the time it was made.
export function settings(inspected) {
  const { Architecture, Os, Config } = inspected;
  if (!Config || typeof Config !== 'object')
    throw Error('Expected the configuration of one image');
  return JSON.stringify(sorted({ Architecture, Os, Config }));
}

export function content(entries, configuration, skip = volatile) {
  const hash = createHash('sha256').update(
    'careflow-image-content-v1\n' + configuration + '\n',
  );
  for (const { path, line } of entries) if (!skip.includes(path)) hash.update(line + '\n');
  return hash.digest('hex');
}

// The runner's own Node runs this, and it may not know `import.meta.main` yet.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [inspect, out] = process.argv.slice(2);
  const [inspected] = JSON.parse(readFileSync(inspect, 'utf8'));
  const configuration = settings(inspected);
  const entries = await manifest(process.stdin);
  writeFileSync(out, configuration + '\n' + entries.map((entry) => entry.line + '\n').join(''));
  console.log(content(entries, configuration));
}
