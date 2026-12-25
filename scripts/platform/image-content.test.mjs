import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { content, manifest, settings, volatile } from './image-content.mjs';

// A tar archive written by hand, so that every field of a header can be set.
function header({
  name,
  mode = 0o644,
  uid = 0,
  gid = 0,
  size = 0,
  mtime = 0,
  type = '0',
  ...rest
}) {
  const block = Buffer.alloc(512);
  const octal = (value, at, length) =>
    block.write(value.toString(8).padStart(length - 1, '0') + '\0', at, length, 'latin1');
  block.write(name, 0, 100, 'utf8');
  octal(mode, 100, 8);
  octal(uid, 108, 8);
  octal(gid, 116, 8);
  octal(size, 124, 12);
  octal(mtime, 136, 12);
  block.fill(' ', 148, 156);
  block.write(type, 156, 1, 'latin1');
  block.write(rest.link ?? '', 157, 100, 'utf8');
  block.write(rest.magic ?? 'ustar\0', 257, 6, 'latin1');
  block.write('00', 263, 2, 'latin1');
  octal(rest.major ?? 0, 329, 8);
  octal(rest.minor ?? 0, 337, 8);
  block.write(rest.prefix ?? '', 345, 155, 'utf8');
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write((sum + (rest.wrong ?? 0)).toString(8).padStart(6, '0') + '\0 ', 148, 8, 'latin1');
  return block;
}
const entry = (fields, data = '') => {
  const bytes = Buffer.from(data);
  return Buffer.concat([
    header({ size: bytes.length, ...fields }),
    bytes,
    Buffer.alloc((512 - (bytes.length % 512)) % 512),
  ]);
};
const end = Buffer.alloc(1024);
// An extended header describes the entry that follows it. Each record starts with its own length.
const extended = (records) =>
  entry(
    { name: 'PaxHeaders/next', type: 'x' },
    Object.entries(records)
      .map(([key, value]) => {
        const rest = ' ' + key + '=' + value + '\n';
        let length = Buffer.byteLength(rest) + 1;
        while (String(length).length + Buffer.byteLength(rest) !== length) length += 1;
        return length + rest;
      })
      .join(''),
  );
async function* pieces(buffer, size) {
  for (let at = 0; at < buffer.length; at += size) yield buffer.subarray(at, at + size);
}
const read = async (parts, size = 4096) =>
  (await manifest(pieces(Buffer.concat([...parts, end]), size))).map((item) => item.line);
const empty = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const hello = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';

test('an entry is named by what it holds and never by a time', async () => {
  const tree = (mtime) => [
    entry({ name: 'app/', type: '5', mode: 0o755, mtime }),
    entry({ name: './app/b.txt', mtime, uid: 1000, gid: 1000 }, 'hello'),
    entry({ name: 'app/a.sh', mode: 0o104755, mtime }),
    entry({ name: 'app/link', type: '2', mode: 0o777, link: '../target', mtime }),
    entry({ name: 'dev/null', type: '3', mode: 0o666, major: 1, minor: 3, mtime }),
    entry({ name: 'run/pipe', type: '6', mtime }),
  ];
  const lines = await read(tree(1));
  assert.deepEqual(lines, [
    'directory 0755 0:0 "app"',
    'file 4755 0:0 "app/a.sh" 0 ' + empty,
    'file 0644 1000:1000 "app/b.txt" 5 ' + hello,
    'symlink 0777 0:0 "app/link" "../target"',
    'character 0666 0:0 "dev/null" 1,3',
    'fifo 0644 0:0 "run/pipe"',
  ]);
  // Another time and another order in the archive give the same lines, in chunks of any size.
  assert.deepEqual(await read(tree(1_800_000_000).reverse(), 7), lines);
  assert.deepEqual(await read(tree(2), 511), lines);

  const changed = async (fields, data) =>
    (await read([entry({ name: 'app/b.txt', ...fields }, data ?? 'hello')]))[0];
  const base = await changed({});
  for (const [name, fields, data] of [
    ['content', {}, 'hellp'],
    ['length', {}, 'hello!'],
    ['mode', { mode: 0o755 }],
    ['owner', { uid: 1 }],
    ['group', { gid: 1 }],
    ['path', { name: 'app/c.txt' }],
    ['kind', { type: '5' }, ''],
  ])
    assert.notEqual(await changed(fields, data), base, name);
});

test('long names, extended headers and hard links are read as tar defines them', async () => {
  const long = 'a/' + 'b'.repeat(120) + '/c.txt';
  const lines = await read([
    entry({ name: 'c.txt', prefix: 'a/' + 'b'.repeat(120) }, 'hello'),
    extended({ path: 'pax/' + long, mtime: '1.5', 'SCHILY.xattr.security.capability': 'x' }),
    entry({ name: 'short' }, 'hello'),
    entry({ name: '././@LongLink', type: 'L' }, 'gnu/' + long + '\0'),
    entry({ name: 'short' }, 'hello'),
    entry({ name: 'ignored', type: 'g' }, '18 comment=global\n'),
    extended({ size: '5', uid: '70000000', gid: '70000001', linkpath: 'x'.repeat(150) }),
    entry({ name: 'big', size: 0 }, 'hello'),
    extended({ linkpath: 'pax/' + long }),
    entry({ name: 'second-name', type: '1', link: 'short', mode: 0o600 }),
    entry({ name: 'old', magic: '\0\0\0\0\0\0', prefix: 'not-a-prefix' }, 'hello'),
    entry({ name: 'café/ü.txt' }, 'hello'),
  ]);
  assert.deepEqual(lines, [
    'file 0644 0:0 "' + long + '" 5 ' + hello,
    'file 0644 70000000:70000001 "big" 5 ' + hello,
    'file 0644 0:0 "café/ü.txt" 5 ' + hello,
    'file 0644 0:0 "gnu/' + long + '" 5 ' + hello,
    'file 0644 0:0 "old" 5 ' + hello,
    'file 0644 0:0 "pax/' + long + '" 5 ' + hello + ' SCHILY.xattr.security.capability=eA==',
    // A hard link is the same file under a second name, with the mode the archive gives it.
    'file 0600 0:0 "second-name" 5 ' + hello,
  ]);
  // A path with a line break stays on one line.
  assert.deepEqual(await read([extended({ path: 'a\nb' }), entry({ name: 'x' })]), [
    'file 0644 0:0 "a\\nb" 0 ' + empty,
  ]);
});

test('a broken archive is an error and never a shorter list', async () => {
  const file = entry({ name: 'a' }, 'hello');
  await assert.rejects(read([entry({ name: 'a', wrong: 1 }, 'hello')]), /wrong checksum/);
  await assert.rejects(read([entry({ name: 'a', type: 'Z' })]), /Unknown tar entry type/);
  await assert.rejects(read([entry({ name: 'b', type: '1', link: 'missing' })]), /hard link/);
  await assert.rejects(
    read([entry({ name: 'd', type: '5' }), entry({ name: 'b', type: '1', link: 'd' })]),
    /hard link/,
  );
  await assert.rejects(manifest(pieces(file.subarray(0, 600), 64)), /ends inside an entry/);
  await assert.rejects(manifest(pieces(file, 64)), /ends inside an entry/);
  await assert.rejects(manifest(pieces(Buffer.alloc(0), 64)), /ends inside an entry/);
  const digits = header({ name: 'a' });
  digits.write('9', 124, 1, 'latin1');
  await assert.rejects(manifest(pieces(digits, 512)), /octal number|wrong checksum/);
});

test(
  'archives that tar itself writes read the same in every format',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'careflow-image-content-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const deep = 'deep/' + 'd'.repeat(90) + '/' + 'e'.repeat(90) + '/' + 'f'.repeat(90);
    mkdirSync(join(root, 'tree', deep), { recursive: true });
    writeFileSync(join(root, 'tree', deep, 'file.txt'), 'hello');
    writeFileSync(join(root, 'tree', 'run.sh'), '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(join(root, 'tree', 'café.txt'), 'hello');
    symlinkSync('run.sh', join(root, 'tree', 'start'));
    linkSync(join(root, 'tree', 'run.sh'), join(root, 'tree', 'again.sh'));
    const tar = (...args) =>
      execFileSync(
        'tar',
        [...args, '--owner=0', '--group=0', '-cf', '-', '-C', join(root, 'tree'), '.'],
        {
          maxBuffer: 16 << 20,
        },
      );
    const lines = async (bytes) =>
      (await manifest(pieces(bytes, 1000))).map((item) => item.line);
    const pax = await lines(tar('--format=pax'));
    // The folder itself, four folders, three files under two more names and one link.
    assert.equal(pax.length, 10);
    assert.ok(pax.includes('directory 0755 0:0 ""'));
    assert.ok(pax.includes('file 0644 0:0 "' + deep + '/file.txt" 5 ' + hello));
    assert.ok(pax.includes('symlink 0777 0:0 "start" "run.sh"'));
    const scripts = pax.filter((line) => /^file .*"(run|again)\.sh"/.test(line));
    assert.equal(scripts.length, 2);
    assert.equal(scripts[0].replace('again', 'run'), scripts[1]);
    assert.deepEqual(await lines(tar('--format=gnu')), pax);
    // Later times and another order of the names give the same lines.
    assert.deepEqual(
      await lines(tar('--format=pax', '--mtime=2030-01-01', '--sort=name')),
      pax,
    );
  },
);

test('the content hash covers files and settings and skips the listed volatile files', () => {
  const inspected = {
    Id: 'sha256:1',
    Created: '2026-01-01T00:00:00Z',
    RepoTags: ['review:app'],
    Architecture: 'amd64',
    Os: 'linux',
    Config: { Env: ['A=1'], Cmd: ['run'], User: 'node', Labels: { b: '2', a: '1' } },
  };
  const configuration = settings(inspected);
  // The time and the names of one build are not part of it, and the order of keys is fixed.
  assert.equal(
    settings({
      Os: 'linux',
      Config: { Labels: { a: '1', b: '2' }, User: 'node', Cmd: ['run'], Env: ['A=1'] },
      Architecture: 'amd64',
      Id: 'sha256:2',
      Created: '2027-01-01T00:00:00Z',
    }),
    configuration,
  );
  assert.notEqual(
    settings({ ...inspected, Config: { ...inspected.Config, User: 'root' } }),
    configuration,
  );
  assert.notEqual(settings({ ...inspected, Architecture: 'arm64' }), configuration);
  assert.throws(() => settings({ Architecture: 'amd64', Os: 'linux' }), /configuration/);

  const entries = [
    { path: 'app/main.js', line: 'file 0644 0:0 "app/main.js" 1 aa' },
    { path: volatile[0], line: 'file 0644 0:0 "x" 1 bb' },
  ];
  const hash = content(entries, configuration);
  assert.match(hash, /^[0-9a-f]{64}$/);
  const other = [entries[0], { ...entries[1], line: 'file 0644 0:0 "x" 1 cc' }];
  assert.equal(content(other, configuration), hash);
  assert.notEqual(content(other, configuration, []), content(entries, configuration, []));
  assert.notEqual(
    content([{ ...entries[0], line: entries[0].line + 'b' }], configuration),
    hash,
  );
  assert.notEqual(content(entries, configuration + ' '), hash);
  assert.notEqual(content([], configuration), hash);
  // Each of these was seen to differ between two builds of one commit. A new name is a decision.
  assert.deepEqual(volatile, [
    'app/node_modules/.modules.yaml',
    'app/node_modules/.pnpm-workspace-state-v1.json',
    'var/log/apk.log',
  ]);
});
