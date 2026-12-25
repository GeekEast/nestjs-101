import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { file, gitStore, publish, retire, serialize } from './preview-record.mjs';

const sha = (n) => n.toString(16).padStart(40, '0');
const image = (n) => ({
  revision: sha(n),
  fingerprint: n.toString(16).padStart(64, '0'),
  digest: 'sha256:' + n.toString(16).padStart(64, '0'),
});
const record = (number, head) => ({
  release: { number, head: sha(head), api: image(head), web: image(head) },
});

// A branch in memory with the one rule that matters: a write lands only on the tip that was read.
function memory(written = () => {}) {
  let tip = 0;
  let files = new Map();
  return {
    get: (path) => files.get(path),
    paths: () => [...files.keys()].sort(),
    read() {
      const seen = files;
      const at = tip;
      return { tip: at, get: (path) => seen.get(path) };
    },
    write(branch, path, text) {
      if (branch.tip !== tip) return false;
      files = new Map(files);
      if (text === undefined) files.delete(path);
      else files.set(path, text);
      tip += 1;
      written(path, text);
      return true;
    },
  };
}

test('a record is written in one exact form or not at all', () => {
  const good = record(7, 3);
  const text = serialize(good);
  assert.deepEqual(JSON.parse(text), good);
  assert.ok(text.endsWith('}\n'));
  // The order of the keys in the input does not change the text.
  const { number, head, api, web } = good.release;
  const shuffled = {
    web: { digest: web.digest, fingerprint: web.fingerprint, revision: web.revision },
    api,
    head,
    number,
  };
  assert.equal(serialize({ release: shuffled }), text);

  const broken = (change) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy);
    return copy;
  };
  for (const [name, value] of Object.entries({
    'no release': {},
    'a list': [good],
    nothing: null,
    'an extra key beside the release': { ...good, note: 'x' },
    'an extra key in the release': broken((r) => (r.release.note = 'x')),
    'a missing image': broken((r) => delete r.release.web),
    'an extra key in an image': broken((r) => (r.release.api.tag = 'x')),
    'a missing digest': broken((r) => delete r.release.api.digest),
    'number zero': broken((r) => (r.release.number = 0)),
    'a number as text': broken((r) => (r.release.number = '7')),
    'a fraction': broken((r) => (r.release.number = 1.5)),
    'a short head': broken((r) => (r.release.head = 'abc1234')),
    'an upper case head': broken((r) => (r.release.head = 'A'.repeat(40))),
    'a short revision': broken((r) => (r.release.web.revision = sha(1).slice(1))),
    'a Git SHA as fingerprint': broken((r) => (r.release.api.fingerprint = sha(1))),
    'a digest without its algorithm': broken((r) => (r.release.api.digest = 'f'.repeat(64))),
    'a tag in place of a digest': broken((r) => (r.release.web.digest = 'preview-7-' + sha(3))),
  }))
    assert.throws(() => serialize(value), /^Error: Expected /, name);

  // A malformed record reaches no branch.
  const store = memory();
  assert.throws(() => publish(store, { release: shuffled, note: 'x' }, () => head));
  assert.deepEqual(store.paths(), []);
});

test('a record follows the head, and a closed pull request keeps none', () => {
  const store = memory();
  let head = sha(1);
  const current = (number) => (number === 7 ? head : undefined);
  assert.equal(publish(store, record(7, 1), current), 'written');
  assert.equal(store.get(file(7)), serialize(record(7, 1)));
  assert.equal(file(7), 'previews/pr-7.json');
  assert.equal(publish(store, record(7, 1), current), 'unchanged');

  // A publication for any head but the current one writes nothing.
  head = sha(2);
  assert.equal(publish(store, record(7, 1), current), 'stale');
  assert.equal(store.get(file(7)), serialize(record(7, 1)));
  assert.equal(publish(store, record(7, 2), current), 'written');
  assert.equal(publish(store, record(7, 1), current), 'stale');
  assert.equal(store.get(file(7)), serialize(record(7, 2)));

  // An open pull request keeps its record. A closed one loses it and gets none.
  assert.equal(retire(store, 7, current), 'kept');
  head = undefined;
  assert.equal(publish(store, record(7, 2), current), 'stale');
  assert.equal(retire(store, 7, current), 'removed');
  assert.equal(retire(store, 7, current), 'absent');
  assert.deepEqual(store.paths(), []);
});

test('the branch is read before the pull request is asked, and asked again after a write', () => {
  const steps = [];
  const store = memory();
  const watched = {
    read: () => (steps.push('read'), store.read()),
    write: (...args) => (steps.push('write'), store.write(...args)),
  };
  const current = () => (steps.push('ask'), sha(1));
  assert.equal(publish(watched, record(7, 1), current), 'written');
  assert.deepEqual(steps, ['read', 'ask', 'write', 'ask']);
  steps.length = 0;
  assert.equal(
    retire(watched, 7, () => (steps.push('ask'), undefined)),
    'removed',
  );
  assert.deepEqual(steps, ['read', 'ask', 'write']);
});

test('a write that lost the race reads and asks again', () => {
  // Between the check and the write of an old publication the head moves and its publication
  // completes. The old one is rejected, asks again and gives up.
  let store = memory();
  let head = sha(1);
  const current = () => head;
  const once = (action) => {
    let done = false;
    return {
      read: () => store.read(),
      write(...args) {
        if (!done) {
          done = true;
          action();
        }
        return store.write(...args);
      },
    };
  };
  const newer = once(() => {
    head = sha(2);
    assert.equal(publish(store, record(7, 2), current), 'written');
  });
  assert.equal(publish(newer, record(7, 1), current), 'stale');
  assert.equal(store.get(file(7)), serialize(record(7, 2)));

  // Another pull request writes in between. Both records stay.
  store = memory();
  head = sha(1);
  const other = once(() =>
    assert.equal(
      publish(store, record(8, 5), () => sha(5)),
      'written',
    ),
  );
  assert.equal(publish(other, record(7, 1), current), 'written');
  assert.deepEqual(store.paths(), [file(7), file(8)]);
  assert.equal(store.get(file(8)), serialize(record(8, 5)));

  // The pull request closes after the check and its cleanup finds nothing yet. The late record
  // is withdrawn.
  store = memory();
  const closing = once(() => {
    head = undefined;
    assert.equal(retire(store, 7, current), 'absent');
  });
  assert.equal(publish(closing, record(7, 1), current), 'withdrawn');
  assert.deepEqual(store.paths(), []);

  // A cleanup that was delayed until the pull request reopened removes nothing.
  store = memory();
  head = sha(1);
  assert.equal(publish(store, record(7, 1), current), 'written');
  assert.equal(retire(store, 7, current), 'kept');

  // A branch that never stands still ends in an error, not in a forced write.
  const busy = { read: () => store.read(), write: () => false };
  head = sha(2);
  assert.throws(() => publish(busy, record(7, 2), current, 3), /moved on every attempt/);
  assert.throws(() => retire(busy, 7, () => undefined, 3), /moved on every attempt/);
});

// A small generator, so that a failing schedule can be repeated from its seed.
function random(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One generated history of pull request 1 beside two others. Before every read, check and write
// of an operation other events may happen, among them whole operations of other writers. It
// returns the rules of formal/preview/Release.tla that the history broke.
function history(seed, publication = publish) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const broken = new Set();
  const heads = [1];
  let open = true;
  let due = false;
  let highest = 0;
  const expected = new Map();
  const store = memory((path, text) => {
    if (path !== file(1) || text === undefined) return;
    const written = heads.indexOf(Number.parseInt(JSON.parse(text).release.head, 16));
    if (written < highest) broken.add('NoRollback');
    highest = Math.max(highest, written);
  });
  const current = (number) =>
    number === 1 ? (open ? sha(heads.at(-1)) : undefined) : sha(100 + number);
  const quietly = (operation) => {
    try {
      return operation();
    } catch (error) {
      assert.match(error.message, /moved on every attempt/);
      return undefined;
    }
  };
  // The store and the check as one writer sees them, with room for others before each step.
  const actor = (depth) => {
    const pause =
      (step) =>
      (...args) => {
        interrupt(depth + 1);
        return step(...args);
      };
    return [{ read: pause(store.read), write: pause(store.write) }, pause(current)];
  };
  const events = [
    () => heads.push(heads.length + 1),
    // A closure starts one cleanup, which runs at some later moment.
    () => ((open = false), (due = true)),
    () => (open = true),
    (depth) => {
      const [branch, ask] = actor(depth);
      quietly(() => publication(branch, record(1, pick(heads)), ask));
    },
    (depth) => {
      const [branch, ask] = actor(depth);
      if (quietly(() => retire(branch, 1, ask))) due = false;
    },
    (depth) => {
      const [branch, ask] = actor(depth);
      const number = pick([2, 3]);
      if (quietly(() => publish(branch, record(number, 100 + number), ask)))
        expected.set(number, serialize(record(number, 100 + number)));
    },
  ];
  function interrupt(depth) {
    while (depth < 3 && next() < 0.35) pick(events)(depth);
  }
  for (let step = 0; step < 12; step += 1) pick(events)(0);

  // A cleanup that has not run yet runs now. One that has run is not repeated.
  if (due) retire(store, 1, current);
  if (!open && store.get(file(1)) !== undefined) broken.add('Clean');
  for (const [number, text] of expected)
    if (store.get(file(number)) !== text) broken.add('OthersKept');
  for (const path of store.paths())
    assert.equal(serialize(JSON.parse(store.get(path))), store.get(path));
  return [...broken].sort();
}

test('generated histories keep every rule of the model', () => {
  for (let seed = 1; seed <= 2000; seed += 1)
    assert.deepEqual(history(seed), [], 'seed ' + seed);
});

test('the generated histories catch a publication that asks before it reads', () => {
  // The same steps in the wrong order, and no second look after the write.
  const asksFirst = (store, value, current) => {
    const { number, head } = value.release;
    if (current(number) !== head) return 'stale';
    for (;;) {
      const branch = store.read();
      if (store.write(branch, file(number), serialize(value))) return 'written';
    }
  };
  const found = new Set();
  for (let seed = 1; seed <= 2000; seed += 1)
    for (const rule of history(seed, asksFirst)) found.add(rule);
  assert.deepEqual([...found].sort(), ['Clean', 'NoRollback']);
});

function repositories(t) {
  const root = mkdtempSync(join(tmpdir(), 'careflow-preview-record-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const remote = join(root, 'remote');
  mkdirSync(remote);
  const git = (...args) => execFileSync('git', args, { cwd: remote, encoding: 'utf8' }).trim();
  git('init', '-q', '--bare');
  let count = 0;
  const store = () => {
    const directory = join(root, 'writer-' + (count += 1));
    mkdirSync(directory);
    return gitStore(remote, directory);
  };
  const show = (number) => git('show', 'preview-state:' + file(number));
  const paths = () => git('ls-tree', '-r', '--name-only', 'preview-state').split('\n');
  return { root, remote, git, store, show, paths };
}

test('records are commits on a branch of a real Git repository', (t) => {
  const { git, store, show, paths } = repositories(t);
  const writer = store();
  let head = sha(1);
  const current = () => head;
  // Nothing exists before the first publication, and a stale one creates nothing.
  assert.equal(writer.read().tip, '');
  assert.equal(writer.read().get(file(7)), undefined);
  assert.equal(publish(writer, record(7, 2), current), 'stale');
  assert.equal(git('for-each-ref'), '');

  assert.equal(publish(writer, record(7, 1), current), 'written');
  assert.equal(show(7) + '\n', serialize(record(7, 1)));
  assert.equal(writer.read().get(file(7)), serialize(record(7, 1)));
  assert.equal(publish(writer, record(7, 1), current), 'unchanged');
  head = sha(2);
  assert.equal(publish(store(), record(7, 2), current), 'written');
  assert.equal(
    publish(store(), record(8, 5), () => sha(5)),
    'written',
  );
  assert.deepEqual(paths(), [file(7), file(8)]);

  head = undefined;
  assert.equal(retire(store(), 7, current), 'removed');
  assert.equal(retire(store(), 7, current), 'absent');
  assert.deepEqual(paths(), [file(8)]);
  assert.equal(show(8) + '\n', serialize(record(8, 5)));

  // One commit per change, each on the one before, and nothing but records in the tree.
  assert.deepEqual(git('log', '--format=%s', 'preview-state').split('\n'), [
    'Remove preview 7',
    'Record preview 8 at ' + sha(5),
    'Record preview 7 at ' + sha(2),
    'Record preview 7 at ' + sha(1),
  ]);
  assert.equal(git('rev-list', '--count', '--min-parents=2', 'preview-state'), '0');
  assert.equal(
    git('log', '-1', '--format=%an <%ae>', 'preview-state'),
    'careflow-preview <careflow-preview@careflow.invalid>',
  );
});

test('the remote rejects a write on an old tip, and the writer starts again', (t) => {
  const { git, remote, store, show, paths } = repositories(t);
  const first = store();
  const second = store();
  let head = sha(1);
  const current = () => head;
  assert.equal(publish(first, record(7, 1), current), 'written');

  // Both writers read the same tip. The second pushes first.
  const tip = first.read();
  assert.equal(
    publish(second, record(8, 5), () => sha(5)),
    'written',
  );
  assert.equal(first.write(tip, file(9), serialize(record(9, 6)), 'late'), false);
  assert.deepEqual(paths(), [file(7), file(8)]);

  // Inside a publication: the head moves and its record lands between the check and the push.
  head = sha(3);
  let raced = false;
  const late = {
    read: () => first.read(),
    write(...args) {
      if (!raced) {
        raced = true;
        head = sha(4);
        assert.equal(publish(second, record(7, 4), current), 'written');
      }
      return first.write(...args);
    },
  };
  assert.equal(publish(late, record(7, 3), current), 'stale');
  assert.equal(raced, true);
  assert.equal(show(7) + '\n', serialize(record(7, 4)));
  assert.equal(git('rev-list', '--count', 'preview-state'), '3');

  // Two first writers of an empty repository: the second does not replace the branch.
  const empty = repositories(t);
  const [a, b] = [empty.store(), empty.store()];
  const none = a.read();
  assert.equal(
    publish(b, record(8, 5), () => sha(5)),
    'written',
  );
  assert.equal(a.write(none, file(7), serialize(record(7, 1)), 'late'), false);
  assert.equal(
    publish(a, record(7, 1), () => sha(1)),
    'written',
  );
  assert.deepEqual(empty.paths(), [file(7), file(8)]);

  // A failure that is no lost race is reported and not retried as one.
  const seen = first.read();
  rmSync(remote, { recursive: true, force: true });
  assert.throws(() => first.write(seen, file(7), serialize(record(7, 2)), 'gone'));
});

test('separate processes writing at once all keep their records', async (t) => {
  const { root, remote, git, paths } = repositories(t);
  // Four processes with three records each, so that their pushes overlap.
  const groups = [10, 20, 30, 40].map((first) => [0, 1, 2].map((n) => first + n));
  const script =
    'import { gitStore, publish } from ' +
    JSON.stringify(pathToFileURL(resolve('scripts/platform/preview-record.mjs')).href) +
    ';\nconst store = gitStore(process.env.REMOTE, process.env.DIRECTORY);\n' +
    'for (const record of JSON.parse(process.env.RECORDS))\n' +
    '  console.log(publish(store, record, () => record.release.head, 100));\n';
  const results = await Promise.all(
    groups.map((numbers) => {
      const directory = join(root, 'process-' + numbers[0]);
      mkdirSync(directory);
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
        env: {
          ...process.env,
          REMOTE: remote,
          DIRECTORY: directory,
          RECORDS: JSON.stringify(numbers.map((number) => record(number, number))),
        },
      });
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      return new Promise((done) =>
        child.on('close', (code) => done(code + ' ' + output.trim().split(/\s+/).join(' '))),
      );
    }),
  );
  assert.deepEqual(
    results,
    groups.map(() => '0 written written written'),
  );
  const numbers = groups.flat();
  assert.deepEqual(paths(), numbers.map(file));
  for (const number of numbers)
    assert.equal(
      git('show', 'preview-state:' + file(number)) + '\n',
      serialize(record(number, number)),
    );
  assert.equal(git('rev-list', '--count', 'preview-state'), String(numbers.length));
  assert.equal(git('rev-list', '--count', '--min-parents=2', 'preview-state'), '0');
});

test('no workflow uses the record script yet', () => {
  for (const name of readdirSync('.github/workflows'))
    assert.doesNotMatch(
      readFileSync('.github/workflows/' + name, 'utf8'),
      /preview-record|preview-state/,
      name,
    );
});
