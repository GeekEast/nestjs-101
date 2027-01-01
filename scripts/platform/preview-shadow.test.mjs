import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { parse } from 'yaml';
import { publisher, snapshot } from '../ci/components.mjs';
import { content, manifest, settings } from './image-content.mjs';
import { file, gitStore, marker, retire, serialize } from './preview-record.mjs';
import { comment, current, judge, shadow, sweep } from './preview-shadow.mjs';

const sha = (n) => n.toString(16).padStart(40, '0');
const hex = (n) => n.toString(16).padStart(64, '0');
// One image as a run sees it: the fingerprint of the head, the content of the image built now
// and the digest behind the tag. A tag that existed was not pushed and keeps its digest.
const built = (inputs, files, digest, pushed = true) => ({
  fingerprint: hex(inputs),
  content: hex(files),
  digest: 'sha256:' + hex(digest),
  pushed,
});
const entry = (head, image) => ({
  revision: sha(head),
  fingerprint: image.fingerprint,
  digest: image.digest,
  content: image.content,
});
// An entry for a tag that existed and that no record vouches for.
const unverified = (head, image) => ({
  revision: sha(head),
  fingerprint: image.fingerprint,
  digest: image.digest,
});

// A branch in memory. A write lands only on the tip that was read.
function memory() {
  let tip = 0;
  let files = new Map();
  return {
    get: (path) => files.get(path),
    set: (path, text) => files.set(path, text),
    read() {
      const seen = files;
      const at = tip;
      return { tip: at, get: (path) => seen.get(path), list: () => [...seen.keys()] };
    },
    write(branch, path, text) {
      if (branch.tip !== tip) return false;
      files = new Map(files);
      if (text === undefined) files.delete(path);
      else files.set(path, text);
      tip += 1;
      return true;
    },
  };
}
const rows = (report) => report.split('\n').filter((line) => /^\| (API|Web) image/.test(line));

test('only an equal fingerprint predicts a reuse, and only equal content confirms it', () => {
  const earlier = entry(1, built(1, 1, 1));
  assert.deepEqual(judge(undefined, built(1, 1, 2)), {
    plan: 'build',
    why: 'no earlier record',
    check: 'none',
  });
  assert.deepEqual(judge(earlier, built(2, 2, 2)), {
    plan: 'build',
    why: 'inputs changed',
    check: 'none',
  });
  // A changed input that leaves the image as it was. A rebuild that nothing needed.
  assert.deepEqual(judge(earlier, built(2, 1, 2)), {
    plan: 'build',
    why: 'inputs changed',
    check: 'unchanged',
  });
  assert.deepEqual(judge(earlier, built(1, 1, 2)), { plan: 'reuse', check: 'confirmed' });
  // The fingerprint missed an input. A reuse would have kept an outdated image.
  assert.deepEqual(judge(earlier, built(1, 2, 2)), { plan: 'reuse', check: 'wrong' });
  // An image that nobody measured is no baseline, whatever its fingerprint says.
  for (const now of [built(1, 1, 2), built(1, 2, 2), built(2, 2, 2)])
    assert.deepEqual(judge(unverified(1, built(1, 1, 1)), now), {
      plan: 'build',
      why: 'the recorded image is unverified',
      check: 'none',
    });
});

test('each run reports its prediction, checks it and records what was really published', () => {
  const store = memory();
  let head = 1;
  const current = () => sha(head);
  const run = (now, at = head) => shadow({ number: 7, head: sha(at), now }, store, current);
  const recorded = () => JSON.parse(store.get(file(7))).release;

  // The first head: nothing to compare with.
  let api = built(10, 100, 1);
  let web = built(20, 200, 2);
  let result = run({ api, web });
  assert.equal(result.answer, 'written');
  assert.deepEqual(result.wrong, []);
  assert.deepEqual(rows(result.report), [
    '| API image | built it: no earlier record | not applicable |',
    '| Web image | built it: no earlier record | not applicable |',
  ]);
  assert.match(result.report, /^<!-- careflow-preview-record -->\n### Preview release record/);
  assert.match(result.report, /Record: Written to `previews\/pr-7\.json`/);
  assert.deepEqual(recorded(), {
    number: 7,
    head: sha(1),
    api: entry(1, api),
    web: entry(1, web),
  });

  // A second head that changes the Web image only. Both were built, so both have new digests.
  head = 2;
  const first = { api, web };
  api = built(10, 100, 3);
  web = built(21, 201, 4);
  result = run({ api, web });
  assert.deepEqual(rows(result.report), [
    '| API image | reused `' +
      first.api.digest.slice(7, 19) +
      '` built at `' +
      sha(1).slice(0, 12) +
      '` | same content as the recorded image |',
    '| Web image | built it: inputs changed | not applicable |',
  ]);
  assert.deepEqual(result.wrong, []);
  // The record names the images that run, also for the one that could have been reused.
  assert.deepEqual(recorded(), {
    number: 7,
    head: sha(2),
    api: entry(2, api),
    web: entry(2, web),
  });

  // A third head with an equal fingerprint and other content. The prediction was wrong.
  head = 3;
  api = built(10, 101, 5);
  web = built(22, 201, 6);
  result = run({ api, web });
  assert.deepEqual(result.wrong, ['api']);
  assert.equal(result.verdicts.api.check, 'wrong');
  assert.equal(result.verdicts.web.check, 'unchanged');
  assert.match(rows(result.report)[0], /\*\*different content from the recorded image\*\* \|$/);
  assert.match(
    rows(result.report)[1],
    /same content as the recorded image although the inputs/,
  );
  assert.match(result.report, /\*\*Wrong reuse prediction for the API image\.\*\*/);
  assert.doesNotMatch(result.report, /prediction for the Web image/);
  // The record is still written. It describes what was published.
  assert.equal(result.answer, 'written');
  assert.deepEqual(recorded().api, entry(3, api));

  // The same head again. Its tags exist, so nothing was pushed. The record of this pull request
  // names those very images at this head and keeps describing them.
  const before = store.get(file(7));
  result = run({ api: { ...api, pushed: false }, web: { ...web, pushed: false } });
  assert.deepEqual(result.wrong, []);
  assert.equal(store.get(file(7)), before);
  assert.match(rows(result.report)[0], /same content as the recorded image\. The tag of this/);
  assert.match(result.report, /so the earlier image stays/);
  // A rebuild of one commit that differs is reported like any other wrong prediction, and the
  // record keeps the content of the image that the tag holds.
  result = run({
    api: { ...api, content: hex(999), pushed: false },
    web: { ...web, pushed: false },
  });
  assert.deepEqual(result.wrong, ['api']);
  assert.equal(store.get(file(7)), before);

  // A run for a head that is no longer current writes nothing.
  result = run({ api: built(1, 1, 7), web: built(2, 2, 8) }, 2);
  assert.equal(result.answer, 'stale');
  assert.match(result.report, /Record: Not written\./);
  assert.equal(store.get(file(7)), before);

  // A value that is no digest is refused before anything is compared or written, also for an
  // image whose content would not be recorded.
  head = 4;
  assert.throws(() => run({ api: { ...api, digest: '' }, web }), /Expected a Git SHA/);
  for (const pushed of [true, false])
    assert.throws(
      () => run({ api, web: { ...web, content: undefined, pushed } }),
      /Expected a Git SHA/,
    );
  for (const pushed of [undefined, 'true', 1])
    assert.throws(() => run({ api: { ...api, pushed }, web }), /Expected to know who pushed/);
  assert.equal(store.get(file(7)), before);

  // A record that cannot be read counts as absent and is replaced.
  for (const text of [
    '{',
    'null',
    '{"release":{}}',
    serialize({ release: recorded() }).trim(),
  ]) {
    const broken = memory();
    broken.set(file(7), text);
    result = shadow({ number: 7, head: sha(4), now: { api, web } }, broken, current);
    assert.match(result.report, /could not be read and was treated as absent/);
    assert.equal(result.verdicts.api.why, 'no earlier record');
    assert.equal(JSON.parse(broken.get(file(7))).release.head, sha(4));
  }
});

test('the content of a rebuild is never recorded for a tag that existed', () => {
  const store = memory();
  let head = 1;
  let open = true;
  const current = () => (open ? sha(head) : undefined);
  const run = (now) => shadow({ number: 7, head: sha(head), now }, store, current);
  const recorded = () => JSON.parse(store.get(file(7))).release;

  // Head 1 is published. Its tags hold digests 1 and 2 with content 100 and 200.
  const api = built(10, 100, 1);
  const web = built(20, 200, 2);
  run({ api, web });
  // The label goes, and the cleanup removes the record. The tags stay in the registry.
  open = false;
  assert.equal(retire(store, 7, current), 'removed');
  assert.equal(store.get(file(7)), undefined);

  // The label returns at the same head. The rebuild of the API differs from the image that the
  // tag still holds. Nothing vouches for that image, so no content is recorded for its digest.
  open = true;
  let result = run({
    api: { ...api, content: hex(101), pushed: false },
    web: { ...web, pushed: false },
  });
  assert.equal(result.answer, 'written');
  assert.deepEqual(recorded(), {
    number: 7,
    head: sha(1),
    api: unverified(1, api),
    web: unverified(1, web),
  });
  assert.doesNotMatch(store.get(file(7)), /"content"/);
  for (const line of rows(result.report))
    assert.match(
      line,
      /built it: no earlier record \| not applicable\. The tag of this head already existed and no record vouches for what it holds\. It is recorded without a content hash and is no baseline for a reuse \|$/,
    );

  // The same head once more. The entry names this tag, and it stays without content.
  result = run({
    api: { ...api, content: hex(101), pushed: false },
    web: { ...web, pushed: false },
  });
  assert.deepEqual(recorded().api, unverified(1, api));
  assert.equal(result.verdicts.api.why, 'the recorded image is unverified');

  // The next head has the fingerprint of head 1 and the content of the rebuild. Digest 1 holds
  // content 100, so this must not confirm a reuse of it.
  head = 2;
  const next = { api: built(10, 101, 3), web: built(20, 200, 4) };
  result = run(next);
  for (const name of ['api', 'web'])
    assert.deepEqual(result.verdicts[name], {
      plan: 'build',
      why: 'the recorded image is unverified',
      check: 'none',
    });
  assert.deepEqual(result.wrong, []);
  assert.doesNotMatch(result.report, /reused|same content/);
  assert.match(rows(result.report)[0], /built it: the recorded image is unverified \| not/);
  // This run pushed its tags, so its content belongs to its digests and is a baseline again.
  assert.deepEqual(recorded(), {
    number: 7,
    head: sha(2),
    api: entry(2, next.api),
    web: entry(2, next.web),
  });
  head = 3;
  result = run({ api: built(10, 101, 5), web: built(20, 201, 6) });
  assert.deepEqual(
    [result.verdicts.api.check, result.verdicts.web.check],
    ['confirmed', 'wrong'],
  );

  // One image pushed and one tag that existed, as after a publication that failed half way.
  head = 4;
  const mixed = memory();
  result = shadow(
    {
      number: 7,
      head: sha(4),
      now: { api: built(10, 101, 7), web: built(20, 201, 8, false) },
    },
    mixed,
    current,
  );
  const half = JSON.parse(mixed.get(file(7))).release;
  assert.deepEqual(half.api, entry(4, built(10, 101, 7)));
  assert.deepEqual(half.web, unverified(4, built(20, 201, 8)));
  assert.doesNotMatch(rows(result.report)[0], /tag of this head/);
  assert.match(rows(result.report)[1], /no record vouches/);

  // A record of this head that names another digest does not describe the tag either.
  const other = memory();
  other.set(
    file(7),
    serialize({
      release: {
        number: 7,
        head: sha(4),
        api: entry(4, built(10, 101, 70)),
        web: entry(4, built(20, 201, 80)),
      },
    }),
  );
  shadow(
    {
      number: 7,
      head: sha(4),
      now: { api: built(10, 101, 7, false), web: built(20, 201, 8, false) },
    },
    other,
    current,
  );
  assert.deepEqual(
    JSON.parse(other.get(file(7))).release.api,
    unverified(4, built(10, 101, 7)),
  );
});

test('a record of another pull request under this path is no baseline', () => {
  const current = () => sha(1);
  const api = built(10, 100, 1);
  const web = built(20, 200, 2);
  // A record of pull request 7 in the exact form, copied to the path of pull request 8.
  const foreign = serialize({
    release: { number: 7, head: sha(1), api: entry(1, api), web: entry(1, web) },
  });
  // The new images have its fingerprints and its content. With its tags pushed, nothing of
  // the other record may be reused. With existing tags of the same digests, nothing of it may
  // be kept.
  for (const pushed of [true, false]) {
    const store = memory();
    store.set(file(8), foreign);
    const now = {
      api: pushed ? built(10, 100, 3) : { ...api, pushed },
      web: pushed ? built(20, 200, 4) : { ...web, pushed },
    };
    const result = shadow({ number: 8, head: sha(1), now }, store, current);
    for (const name of ['api', 'web'])
      assert.deepEqual(result.verdicts[name], {
        plan: 'build',
        why: 'no earlier record',
        check: 'none',
      });
    assert.match(
      result.report,
      /\nThe record on the branch names another pull request and was not used\.\n/,
    );
    assert.doesNotMatch(result.report, /reused|same content|could not be read/);
    // The publication of this pull request repairs the file.
    assert.equal(result.answer, 'written');
    const make = pushed ? entry : unverified;
    assert.deepEqual(JSON.parse(store.get(file(8))).release, {
      number: 8,
      head: sha(1),
      api: make(1, now.api),
      web: make(1, now.web),
    });
  }
  // The same record under its own path is the baseline of pull request 7.
  const own = memory();
  own.set(file(7), foreign);
  const result = shadow(
    {
      number: 7,
      head: sha(1),
      now: { api: { ...api, pushed: false }, web: built(20, 200, 4) },
    },
    own,
    current,
  );
  assert.deepEqual(result.verdicts.api, { plan: 'reuse', check: 'confirmed' });
  assert.doesNotMatch(result.report, /another pull request/);
});

// A small generator, so that a failing history can be repeated from its seed.
function random(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One generated history of commits and publications. Every commit has the files that really
// decide each image, kept here and never shown to the script. A fingerprint sees the `listed`
// part of them. The registry and what each of its digests really holds are kept here too.
// - `blind`: the fingerprint misses the `hidden` part, as a wrong allowlist would.
// - `drift`: something outside the commit changes between builds, such as a base image, so a
//   rebuild of one commit can differ from the image that its tag holds.
// - `lie`: the publisher says that it pushed every tag, also one that existed.
function history(seed, { blind = false, drift = false, lie = false } = {}) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const commits = [{ api: { listed: 1, hidden: 1 }, web: { listed: 2, hidden: 1 } }];
  const print = (commit, image) =>
    commits[commit][image].listed * 1000 + (blind ? 0 : commits[commit][image].hidden);
  let world = 0;
  const files = (commit, image) =>
    (commits[commit][image].listed * 1000 + commits[commit][image].hidden) * 1000 + world;
  const tags = new Map();
  const holds = new Map();
  const store = memory();
  let open = true;
  const seen = { confirmed: 0, wrong: 0, missed: 0, false: 0, untruthful: 0, unverified: 0 };
  const current = () => (open ? sha(commits.length - 1) : undefined);
  // Every content on the branch is what the digest beside it really holds, and every digest is
  // the one behind the tag of the revision beside it.
  const check = () => {
    const text = store.get(file(7));
    if (!text) return;
    const { release } = JSON.parse(text);
    for (const image of ['api', 'web']) {
      const { revision, digest, content } = release[image];
      if (digest !== tags.get(image + Number.parseInt(revision, 16))) seen.untruthful += 1;
      if (content !== undefined && content !== holds.get(digest)) seen.untruthful += 1;
    }
  };
  const publication = () => {
    const commit = Math.floor(next() * commits.length);
    const now = {};
    for (const image of ['api', 'web']) {
      const tag = image + commit;
      const content = hex(files(commit, image));
      const pushed = !tags.has(tag);
      if (pushed) {
        tags.set(tag, 'sha256:' + hex(holds.size + 1));
        holds.set(tags.get(tag), content);
      }
      now[image] = {
        fingerprint: hex(print(commit, image)),
        content,
        digest: tags.get(tag),
        pushed: pushed || lie,
      };
    }
    const text = store.get(file(7));
    const earlier = text && JSON.parse(text).release;
    const result = shadow({ number: 7, head: sha(commit), now }, store, current);
    if (result.answer === 'written')
      for (const image of ['api', 'web'])
        if (JSON.parse(store.get(file(7))).release[image].content === undefined)
          seen.unverified += 1;
    for (const image of ['api', 'web']) {
      const { plan, check: verdict } = result.verdicts[image];
      if (plan !== 'reuse') continue;
      // The image that a reuse would have kept, against the image that was built now.
      const same = holds.get(earlier[image].digest) === now[image].content;
      if (verdict === 'confirmed') seen[same ? 'confirmed' : 'missed'] += 1;
      else seen[same ? 'false' : 'wrong'] += 1;
    }
  };
  const events = [
    // A push that changes a listed file, a hidden file or nothing that enters an image.
    () => {
      const last = commits.at(-1);
      const image = pick(['api', 'web', 'none']);
      const part = pick(['listed', 'hidden']);
      commits.push({
        ...last,
        ...(image === 'none'
          ? {}
          : { [image]: { ...last[image], [part]: last[image][part] + 1 } }),
      });
    },
    () => (open = false),
    () => (open = true),
    () => retire(store, 7, current),
    () => drift && (world += 1),
    publication,
    publication,
  ];
  for (let step = 0; step < 40; step += 1) {
    pick(events)();
    check();
  }
  return seen;
}
const histories = (options) => {
  const total = { confirmed: 0, wrong: 0, missed: 0, false: 0, untruthful: 0, unverified: 0 };
  for (let seed = 1; seed <= 2000; seed += 1)
    for (const [key, count] of Object.entries(history(seed, options))) total[key] += count;
  return total;
};

test('generated histories confirm a reuse only when the real inputs are equal', () => {
  const total = histories();
  // With a fingerprint that sees every input no prediction is wrong.
  assert.ok(total.confirmed > 1000, 'reuses confirmed: ' + total.confirmed);
  assert.ok(total.unverified > 100, 'entries without content: ' + total.unverified);
  assert.deepEqual([total.wrong, total.missed, total.false, total.untruthful], [0, 0, 0, 0]);
});

test('the generated histories catch a fingerprint that misses an input', () => {
  const total = histories({ blind: true });
  // Every reuse after a hidden change is reported, and none is confirmed.
  assert.ok(total.wrong > 100, 'wrong predictions reported: ' + total.wrong);
  assert.ok(total.confirmed > 100);
  assert.deepEqual([total.missed, total.false, total.untruthful], [0, 0, 0]);
});

test('generated histories never record content for a digest that holds something else', () => {
  // Rebuilds differ from the images behind existing tags. Every recorded content is still what
  // its digest holds, and a confirmed reuse is a reuse of an image with the content built now.
  const total = histories({ drift: true });
  assert.ok(total.unverified > 1000, 'entries without content: ' + total.unverified);
  assert.ok(total.confirmed > 100, 'reuses confirmed: ' + total.confirmed);
  assert.ok(total.wrong > 100, 'reuses that drift broke: ' + total.wrong);
  assert.deepEqual([total.missed, total.false, total.untruthful], [0, 0, 0]);
});

test('the generated histories catch a publisher that claims a tag it did not push', () => {
  const total = histories({ drift: true, lie: true });
  assert.ok(total.untruthful > 100, 'contents under a wrong digest: ' + total.untruthful);
  assert.ok(total.missed > 10, 'reuses confirmed against another image: ' + total.missed);
});

test('a cleanup takes no number from anyone and removes every record that is due', () => {
  const store = memory();
  const record = (number) =>
    serialize({
      release: {
        number,
        head: sha(number),
        api: entry(number, built(1, 1, number)),
        web: entry(number, built(2, 2, number + 100)),
      },
    });
  for (const number of [7, 8, 9, 12]) store.set(file(number), record(number));
  // Files that are no record of a pull request are left alone.
  for (const path of [
    'previews/pr-08.json',
    'previews/pr-0.json',
    'previews/notes.md',
    'README.md',
  ])
    store.set(path, 'kept\n');
  const asked = [];
  // 7 is open and opted in. 8 and 9 are closed. GitHub does not answer for 12, the first one.
  const current = (number) => {
    asked.push(number);
    if (number === 12) throw Error('rate limit');
    return number === 7 ? sha(7) : undefined;
  };
  const answers = sweep(store, current);
  assert.deepEqual(
    answers.map(({ number, path, answer }) => [number ?? path, answer]),
    [
      ['README.md', 'ignored'],
      ['previews/notes.md', 'ignored'],
      ['previews/pr-0.json', 'ignored'],
      ['previews/pr-08.json', 'ignored'],
      [12, 'failed'],
      [7, 'kept'],
      [8, 'removed'],
      [9, 'removed'],
    ],
  );
  assert.match(answers[4].error.message, /rate limit/);
  assert.deepEqual([...new Set(asked)].sort(), [12, 7, 8, 9]);
  // The record that could not be decided and the one that is still wanted both stay.
  assert.equal(store.get(file(7)), record(7));
  assert.equal(store.get(file(12)), record(12));
  assert.equal(store.get(file(8)), undefined);
  assert.equal(store.get(file(9)), undefined);
  assert.equal(store.get('previews/pr-08.json'), 'kept\n');
  assert.equal(store.get('README.md'), 'kept\n');
  assert.deepEqual(
    sweep(memory(), () => assert.fail('asked')),
    [],
  );
});

test('a later cleanup without any pull request event removes what an earlier one left', () => {
  const store = memory();
  const record = (number) =>
    serialize({
      release: {
        number,
        head: sha(number),
        api: entry(number, built(1, 1, number)),
        web: entry(number, built(2, 2, number + 100)),
      },
    });
  for (const number of [7, 8]) store.set(file(number), record(number));
  // 7 is open and opted in. 8 has closed, and its own cleanup never ran or got no answer.
  let answers = true;
  const current = (number) => {
    if (number === 8 && !answers) throw Error('Server Error');
    return number === 7 ? sha(7) : undefined;
  };
  const outcome = () => sweep(store, current).map(({ number, answer }) => [number, answer]);

  // GitHub does not answer for the closed pull request. Its record stays, and so does the
  // record of the one that is still wanted.
  answers = false;
  assert.deepEqual(outcome(), [
    [7, 'kept'],
    [8, 'failed'],
  ]);
  assert.equal(store.get(file(7)), record(7));
  assert.equal(store.get(file(8)), record(8));

  // The next run is a scheduled or a manual one. Nothing happened to a pull request between.
  answers = true;
  assert.deepEqual(outcome(), [
    [7, 'kept'],
    [8, 'removed'],
  ]);
  assert.equal(store.get(file(7)), record(7));
  assert.equal(store.get(file(8)), undefined);
  // A run with nothing to do changes nothing.
  assert.deepEqual(outcome(), [[7, 'kept']]);
  assert.equal(store.get(file(7)), record(7));

  // No answer for a pull request that is still wanted never removes its record either.
  const failing = () => {
    throw Error('Server Error');
  };
  assert.deepEqual(
    sweep(store, failing).map(({ number, answer }) => [number, answer]),
    [[7, 'failed']],
  );
  assert.equal(store.get(file(7)), record(7));
});

const repo = { full_name: 'GeekEast/nestjs-101' };
const pull = (patch = {}) => ({
  number: 7,
  state: 'open',
  head: { repo, sha: sha(5) },
  base: { repo, ref: 'main' },
  user: { login: 'GeekEast' },
  labels: [{ name: 'preview' }],
  ...patch,
});

test('a pull request counts as open and opted in by the rule of the publisher', () => {
  const asked = [];
  const ask = (pr) => current(7, (args) => (asked.push(args), pr));
  assert.equal(ask(pull()), sha(5));
  assert.deepEqual(asked, [['repos/GeekEast/nestjs-101/pulls/7']]);
  for (const patch of [
    { state: 'closed' },
    { labels: [] },
    { labels: [{ name: 'preview-ready' }] },
    { user: { login: 'someone' } },
    { base: { repo, ref: 'next' } },
    { head: { repo: { full_name: 'example/fork' }, sha: sha(5) } },
    { number: 8 },
  ])
    assert.equal(ask(pull(patch)), undefined, JSON.stringify(patch));
  // An answer that is no pull request is an error and never a closed pull request.
  assert.throws(() => ask({ message: 'Not Found' }));
  assert.throws(() => ask(pull({ head: { repo, sha: 'main' } })));
  assert.throws(() =>
    current(7, () => {
      throw Error('rate limit');
    }),
  );
});

test('the report is one comment of the bot, and a missing record is said in it', () => {
  const bot = { login: 'github-actions[bot]', type: 'Bot' };
  const marker = '<!-- careflow-preview-record -->\n';
  const post = (input, comments = [], pr = pull()) => {
    const calls = [];
    const order = [];
    const api = (args, body) => {
      if (args.at(-1).endsWith('/pulls/7')) return (order.push('pull request'), pr);
      if (args[0] === '--paginate') return (order.push('comments'), [comments]);
      order.push('write');
      calls.push([args, body]);
      return {};
    };
    return [comment({ number: 7, head: sha(5), ...input }, api), calls, order];
  };
  const report = marker + '### Preview release record · shadow mode\n\nNew\n';
  // The pull request is asked last, after the comments are listed and right before the write.
  assert.deepEqual(post({ report }), [
    'created',
    [[['--method', 'POST', 'repos/GeekEast/nestjs-101/issues/7/comments'], report]],
    ['comments', 'pull request', 'write'],
  ]);
  const own = { id: 31, user: bot, body: marker + 'Old\n' };
  const others = [
    { id: 30, user: { login: 'GeekEast', type: 'User' }, body: marker + 'Mine\n' },
    { id: 32, user: bot, body: '<!-- careflow-private-preview -->\nLink\n' },
  ];
  assert.deepEqual(post({ report }, [...others, own]), [
    'updated',
    [[['--method', 'PATCH', 'repos/GeekEast/nestjs-101/issues/comments/31'], report]],
    ['comments', 'pull request', 'write'],
  ]);
  assert.deepEqual(post({ report }, [{ ...own, body: report }]).slice(0, 2), ['unchanged', []]);

  // A pull request that closed or lost the label keeps its head, and its cleanup may have
  // removed the record already. A late report neither creates nor updates a comment. A run for
  // an older head leaves the comment to the run of the current head.
  for (const [name, patch] of [
    ['closed', { state: 'closed' }],
    ['without the label', { labels: [] }],
    ['with the readiness label only', { labels: [{ name: 'preview-ready' }] }],
    ['at a newer head', { head: { repo, sha: sha(6) } }],
  ])
    for (const comments of [[], [own], [...others, own]])
      for (const input of [{ report }, { report: '', results: 'Jobs: record skipped.' }])
        assert.deepEqual(
          post(input, comments, pull(patch)),
          ['skipped', [], ['comments', 'pull request']],
          name,
        );
  // An error of the API is never read as a pull request that may still be written to.
  assert.throws(() => post({ report }, [own], { message: 'Server Error' }));

  const [, [[, body]]] = post({
    report: '',
    results: 'Jobs: publish success, record failure.',
  });
  assert.ok(body.startsWith(marker));
  assert.match(body, /\*\*No record was written\.\*\* A missing record changes nothing about/);
  assert.match(body, /Jobs: publish success, record failure\./);
});

function repositories(t) {
  const root = mkdtempSync(join(tmpdir(), 'careflow-preview-shadow-'));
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
  return { root, remote, git, store };
}

test('the record of a run is a commit on a real Git branch and goes when the pull request closes', (t) => {
  const { git, store } = repositories(t);
  let head = sha(1);
  const current = () => head;
  const show = () => JSON.parse(git('show', 'preview-state:' + file(7))).release;
  const first = { api: built(10, 100, 1), web: built(20, 200, 2) };
  assert.equal(shadow({ number: 7, head, now: first }, store(), current).answer, 'written');
  assert.deepEqual(show().api, entry(1, first.api));

  head = sha(2);
  const second = { api: built(10, 100, 3), web: built(21, 201, 4) };
  const result = shadow({ number: 7, head, now: second }, store(), current);
  assert.deepEqual(
    [result.verdicts.api.check, result.verdicts.web.plan],
    ['confirmed', 'build'],
  );
  assert.deepEqual(show(), {
    number: 7,
    head,
    api: entry(2, second.api),
    web: entry(2, second.web),
  });
  assert.equal(git('rev-list', '--count', 'preview-state'), '2');

  // A cleanup finds the record on the branch and removes it once the pull request has closed.
  assert.deepEqual(store().read().list(), [file(7)]);
  assert.deepEqual(sweep(store(), current), [{ number: 7, answer: 'kept' }]);
  head = undefined;
  assert.deepEqual(sweep(store(), current), [{ number: 7, answer: 'removed' }]);
  assert.equal(git('ls-tree', '-r', '--name-only', 'preview-state'), '');
  assert.deepEqual(store().read().list(), []);
});

test('a cleanup of a repository without the branch finds nothing', (t) => {
  const { store } = repositories(t);
  assert.deepEqual(store().read().list(), []);
  assert.deepEqual(
    sweep(store(), () => assert.fail('asked')),
    [],
  );
});

const workflow = (name) => parse(readFileSync('.github/workflows/' + name, 'utf8'));

test('shadow mode cannot stop, delay or change the preview', () => {
  const { jobs } = workflow('private-preview.yml');
  const shadowJobs = ['inspect', 'record', 'report'];
  assert.deepEqual(Object.keys(jobs), [
    'gate',
    'plan',
    'build',
    'publish',
    'commit',
    'activate',
    ...shadowJobs,
  ]);
  // No job of the preview waits for a shadow job or reads one.
  for (const name of ['gate', 'plan', 'build', 'publish', 'commit', 'activate']) {
    for (const needed of [jobs[name].needs ?? []].flat())
      assert.ok(!shadowJobs.includes(needed), name + ' needs ' + needed);
    assert.doesNotMatch(JSON.stringify(jobs[name]), /needs\.(inspect|record|report)\b/, name);
  }
  assert.deepEqual(jobs.activate.needs, ['gate', 'publish', 'commit']);
  assert.match(
    jobs.activate.if,
    /needs\.publish\.result == 'success' && \(needs\.gate\.outputs\.selective == 'false' \|\|/,
  );

  // The publishing step gained one line that notes a pushed tag and cannot fail. The added step
  // comes last and cannot fail the job.
  const steps = jobs.publish.steps;
  const push = steps.findIndex((step) => step.name?.startsWith('Publish immutable tags'));
  assert.equal(steps[push].id, undefined);
  assert.equal(steps[push]['continue-on-error'], undefined);
  assert.match(steps[push].run, /publish "preview-\$NUMBER-\$REVISION" review:app\n$/);
  assert.match(
    steps[push].run,
    / {4}docker push "\$REPOSITORY:\$tag"\n {4}# [^\n]*\n {4}echo "\$tag" >> "\$RUNNER_TEMP\/pushed-tags" \|\| true\n {2}fi\n/,
  );
  assert.equal(steps[push].run.match(/pushed-tags/g).length, 1);
  assert.equal(push, steps.length - 2);
  const pushed = steps.at(-1);
  assert.equal(pushed.id, 'pushed');
  assert.equal(pushed['continue-on-error'], true);
  assert.doesNotMatch(pushed.run, /docker|put-image|batch-delete|ecr get-login|imagePushedAt/);
  assert.match(pushed.run, /grep -Fxq -- "\$tag" "\$RUNNER_TEMP\/pushed-tags"/);
  assert.deepEqual(Object.keys(jobs.publish.outputs), [
    'record',
    'api_digest',
    'api_pushed',
    'web_digest',
    'web_pushed',
  ]);
  assert.deepEqual(jobs.publish.permissions, { contents: 'read', 'id-token': 'write' });

  // The report runs whatever happened and only for a pull request that the gate let through.
  assert.equal(
    jobs.report.if,
    "always() && needs.gate.outputs.number != '' && needs.gate.outputs.selective != 'true'",
  );
  assert.deepEqual(jobs.report.needs, ['gate', 'inspect', 'publish', 'record']);
  assert.deepEqual(jobs.report.permissions, { contents: 'read', 'pull-requests': 'write' });
  assert.equal(jobs.inspect.if, "needs.gate.outputs.selective != 'true'");
  assert.equal(jobs.record.if, undefined);
});

test('only trusted code writes the record, away from the head, its images and AWS', () => {
  const { jobs } = workflow('private-preview.yml');
  const { inspect, record, report } = jobs;
  const text = (job) => JSON.stringify(job);

  // The job that handles the images of the pull request can write nothing.
  assert.deepEqual(inspect.permissions, { contents: 'read' });
  assert.doesNotMatch(
    text(inspect),
    /secrets\.|id-token|aws |GH_TOKEN|github\.token|docker (run|start|exec|build|push)/,
  );
  assert.match(text(inspect), /docker create/);
  // The head arrives as Git objects in a bare repository and is never checked out.
  const fetch = inspect.steps.find((step) => step.id === 'inputs').run;
  assert.match(fetch, /git init -q --bare "\$objects"/);
  assert.match(
    fetch,
    /fetch -q --depth 1 https:\/\/github\.com\/GeekEast\/nestjs-101\.git "\$REVISION"/,
  );
  assert.doesNotMatch(fetch, /checkout|worktree|reset|archive|submodule/);

  // The job that may write loads no image, downloads no artifact and has no AWS identity.
  const writer = {
    id: 'writer',
    uses: workflow('release-attempt.yml').jobs.propose.steps.find((step) => step.id === 'app')
      .uses,
    with: {
      'client-id': '${{ secrets.PROMOTION_CLIENT_ID }}',
      'private-key': '${{ secrets.PROMOTION_PRIVATE_KEY }}',
      'permission-contents': 'write',
    },
  };
  const checkWriter = (job) => {
    assert.equal(job.environment, 'dev-promotion');
    assert.deepEqual(job.permissions, { contents: 'read', 'pull-requests': 'read' });
    assert.deepEqual(job.steps[1], writer);
    assert.equal(job.steps[2].env.PREVIEW_STATE_TOKEN, '${{ steps.writer.outputs.token }}');
    assert.equal(job.steps[2].env.GH_TOKEN, '${{ github.token }}');
    assert.doesNotMatch(text(job.steps.filter((step) => step.id !== 'writer')), /secrets\./);
  };
  checkWriter(record);
  assert.deepEqual(record.needs, ['gate', 'inspect', 'publish']);
  assert.doesNotMatch(text(record), /id-token|aws|docker|artifact|REVISION\b.*fetch|git /);
  assert.deepEqual(
    record.steps.map((step) => step.uses?.split('@')[0] ?? step.run),
    [
      'actions/checkout',
      'actions/create-github-app-token',
      'node scripts/platform/preview-shadow.mjs record',
    ],
  );
  assert.deepEqual(
    report.steps.map((step) => step.uses?.split('@')[0] ?? step.run),
    ['actions/checkout', 'node scripts/platform/preview-shadow.mjs comment'],
  );
  // Every checkout is the default one of a workflow that runs from main, without a stored token.
  for (const job of [inspect, record, report])
    assert.deepEqual(job.steps[0].with, { 'persist-credentials': false });
  assert.deepEqual(Object.keys(workflow('private-preview.yml').on), ['workflow_run']);

  // The cleanup runs the workflow and the script of main, whatever the pull request changed.
  // It starts after the comment cleanup, which runs when a pull request closes or loses a label.
  const cleanup = workflow('retire-preview-record.yml');
  const before = workflow('retire-preview-comment.yml');
  // Only a manual run can ask to verify the empty branch after cleanup.
  assert.deepEqual(cleanup.on, {
    workflow_run: { workflows: [before.name], types: ['completed'] },
    schedule: [{ cron: '17 3 * * *' }],
    workflow_dispatch: {
      inputs: {
        verify_writer: {
          type: 'boolean',
          default: false,
          description:
            'Verify App access with an empty commit on an empty preview-state branch',
        },
      },
    },
  });
  assert.deepEqual(Object.keys(cleanup.jobs), ['retire']);
  assert.equal(before.name, 'Retire private preview link');
  assert.deepEqual(before.on, { pull_request: { types: ['closed', 'unlabeled'] } });
  assert.deepEqual(cleanup.permissions, {});
  const { retire: job } = cleanup.jobs;
  assert.equal(
    job.if,
    "github.repository == 'GeekEast/nestjs-101' && github.ref == 'refs/heads/main'",
  );
  checkWriter(job);
  assert.deepEqual(job.steps[0].with, { 'persist-credentials': false });
  assert.deepEqual(
    job.steps.map((step) => step.uses?.split('@')[0] ?? step.run),
    [
      'actions/checkout',
      'actions/create-github-app-token',
      'node scripts/platform/preview-shadow.mjs retire',
      'node scripts/platform/preview-shadow.mjs verify-writer',
    ],
  );
  // Nothing of the run that started it reaches the job, not even a pull request number.
  assert.equal(
    job.steps[3].if,
    "github.event_name == 'workflow_dispatch' && inputs.verify_writer",
  );
  assert.deepEqual(job.steps[3].env, {
    PREVIEW_STATE_TOKEN: '${{ steps.writer.outputs.token }}',
  });
  assert.doesNotMatch(text(cleanup.jobs), /github\.event\.|id-token|docker|aws|artifact/);

  // GitHub starts no pull_request_target workflow in a public repository unless a policy
  // allows it, so a job on that event never runs here.
  for (const name of readdirSync('.github/workflows'))
    assert.equal(workflow(name).on.pull_request_target, undefined, name);

  // No other job in any workflow can write the branch through this script.
  const writers = [];
  for (const name of readdirSync('.github/workflows'))
    for (const [id, job] of Object.entries(workflow(name).jobs))
      if (
        /preview-shadow\.mjs (record|retire)|preview-selective\.mjs commit|preview-record|preview-state/.test(
          text(job),
        )
      )
        writers.push(name + ' ' + id);
  assert.deepEqual(writers, [
    'private-preview.yml commit',
    'private-preview.yml record',
    'retire-preview-record.yml retire',
  ]);
});

// The steps below run as the runner would run them, against local stand-ins for GitHub, AWS
// and Docker. The workflow itself runs only from main, so nothing else can try them earlier.
const bash = (run, env, cwd = process.cwd()) =>
  execFileSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', run], {
    cwd,
    stdio: 'pipe',
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
const fake = (directory, name, script) => {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), '#!/bin/sh\n' + script);
  chmodSync(join(directory, name), 0o755);
};
const outputs = (path) =>
  Object.fromEntries(
    readFileSync(path, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split(/=(.*)/s).slice(0, 2)),
  );

test(
  'the publishing job says which tags it pushed, and saying so cannot stop a publication',
  { skip: process.platform === 'win32' },
  (t) => {
    const work = mkdtempSync(join(tmpdir(), 'careflow-shadow-pushed-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const { steps } = workflow('private-preview.yml').jobs.publish;
    const push = steps.find((step) => step.name?.startsWith('Publish immutable tags')).run;
    const report = steps.at(-1).run;
    const registry = join(work, 'registry');
    const host = '123456789012.dkr.ecr.ap-southeast-2.amazonaws.com';
    // A registry in a file. A tag that is in it is found, and a push adds a new digest.
    fake(
      join(work, 'bin'),
      'aws',
      [
        'echo "$*" >> "$CALLS"',
        '[ -z "$LOOKUP_FAILS" ] || { echo "AccessDeniedException" >&2; exit 254; }',
        'case "$*" in',
        '"ecr get-login-password") echo a-login-word;;',
        '*describe-images*)',
        '  tag=$(echo "$*" | sed -n "s/.*imageTag=\\([^ ]*\\).*/\\1/p")',
        '  line=$(grep "^$tag " "$REGISTRY") || { echo "(ImageNotFoundException)" >&2; exit 254; }',
        '  echo "${line#* }";;',
        'esac',
        '',
      ].join('\n'),
    );
    fake(
      join(work, 'bin'),
      'docker',
      [
        'echo "$*" >> "$CALLS"',
        'case "$1" in',
        'login) cat > /dev/null;;',
        'push)',
        '  [ -z "$PUSH_FAILS" ] || exit 1',
        '  printf "%s sha256:%064d\\n" "${2##*:}" "$(($(wc -l < "$REGISTRY") + 11))" >> "$REGISTRY";;',
        'esac',
        '',
      ].join('\n'),
    );
    let count = 0;
    // One job: its own temporary folder, the publishing step and then the reporting step.
    const job = (env = {}, prepare = () => {}) => {
      const temp = join(work, 'job-' + (count += 1));
      mkdirSync(temp);
      prepare(temp);
      const all = {
        PATH: join(work, 'bin') + delimiter + process.env.PATH,
        RUNNER_TEMP: temp,
        GITHUB_OUTPUT: join(temp, 'out'),
        CALLS: join(temp, 'calls'),
        REGISTRY: registry,
        REPOSITORY: host + '/careflow-sandbox',
        NUMBER: '7',
        REVISION: sha(5),
        ...env,
      };
      bash(push, all);
      const pushes = readFileSync(all.CALLS, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('push '))
        .map((line) => line.split(':').at(-1).replace(/-.*/, ''));
      bash(report, all);
      return { pushes, ...outputs(all.GITHUB_OUTPUT) };
    };
    const held = (tag) =>
      readFileSync(registry, 'utf8')
        .split('\n')
        .find((line) => line.startsWith(tag + ' '))
        ?.split(' ')[1];
    const api = 'preview-7-' + sha(5);
    const web = 'preview-web-7-' + sha(5);

    // A first publication pushes every tag and says so.
    writeFileSync(registry, '');
    const first = job();
    assert.deepEqual(first, {
      pushes: ['preview', 'preview', 'preview'],
      api_digest: held(api),
      api_pushed: 'true',
      web_digest: held(web),
      web_pushed: 'true',
    });
    assert.match(first.api_digest, /^sha256:[0-9]{64}$/);
    assert.notEqual(first.api_digest, first.web_digest);

    // A second job for the same head pushes nothing, and its digests are the earlier ones.
    assert.deepEqual(job(), {
      pushes: [],
      api_digest: first.api_digest,
      api_pushed: 'false',
      web_digest: first.web_digest,
      web_pushed: 'false',
    });

    // After a publication that failed half way only the missing tag is pushed.
    writeFileSync(registry, web + ' ' + first.web_digest + '\n');
    const half = job();
    assert.deepEqual([half.api_pushed, half.web_pushed], ['true', 'false']);
    assert.equal(half.pushes.length, 2);
    assert.equal(half.web_digest, first.web_digest);

    // The list of pushed tags cannot be written. Every image is still published. Nothing then
    // says that a tag was pushed, so no content will be recorded for it.
    writeFileSync(registry, '');
    const blocked = job({}, (temp) => mkdirSync(join(temp, 'pushed-tags')));
    assert.equal(blocked.pushes.length, 3);
    assert.deepEqual([blocked.api_pushed, blocked.web_pushed], ['false', 'false']);
    assert.equal(blocked.api_digest, held(api));

    // A push that fails and a lookup that fails still stop the publication as before.
    writeFileSync(registry, '');
    assert.throws(() => job({ PUSH_FAILS: '1' }));
    assert.equal(readFileSync(registry, 'utf8'), '');
    assert.throws(() => job({ LOOKUP_FAILS: '1' }));
    assert.equal(readFileSync(registry, 'utf8'), '');
    assert.doesNotMatch(readFileSync(join(work, 'job-' + count, 'calls'), 'utf8'), /^push /m);

    // In the reporting step an error or an answer that is no digest writes no output.
    for (const [name, script] of [
      ['failing', 'exit 254\n'],
      ['none', 'echo None\n'],
      ['odd', 'echo "sha256:' + hex(1) + ' x"\n'],
    ]) {
      fake(join(work, name), 'aws', script);
      const out = join(work, name + '.out');
      assert.throws(
        () =>
          bash(report, {
            PATH: join(work, name) + delimiter + process.env.PATH,
            RUNNER_TEMP: work,
            GITHUB_OUTPUT: out,
            NUMBER: '7',
            REVISION: sha(5),
          }),
        name,
      );
      assert.ok(!existsSync(out), name);
    }
  },
);

test(
  'the inspecting job fingerprints the head from its objects and hashes both images unstarted',
  { skip: process.platform === 'win32' },
  async (t) => {
    const work = mkdtempSync(join(tmpdir(), 'careflow-shadow-inspect-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const { steps } = workflow('private-preview.yml').jobs.inspect;

    // A head whose own copy of the publisher differs from the one on main.
    const origin = join(work, 'origin');
    const git = (...args) =>
      execFileSync(
        'git',
        ['-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=/dev/null', ...args],
        {
          cwd: origin,
          encoding: 'utf8',
        },
      ).trim();
    const write = (path, text) => {
      mkdirSync(dirname(join(origin, path)), { recursive: true });
      writeFileSync(join(origin, path), text);
    };
    mkdirSync(origin);
    git('init', '-q');
    git('config', 'uploadpack.allowAnySHA1InWant', 'true');
    write('Dockerfile', 'FROM base\n');
    write('.dockerignore', '**\n!apps/api/src/**\n');
    write('apps/web/Dockerfile', 'FROM base\n');
    write('apps/web/Dockerfile.dockerignore', '**\n!apps/web/src/**\n');
    write('apps/api/src/main.ts', 'api\n');
    write('apps/web/src/main.tsx', 'web\n');
    write(
      publisher,
      'jobs:\n  build:\n    steps:\n      - run: docker build --build-arg EVIL=1 .\n',
    );
    git('add', '-A');
    git(
      '-c',
      'user.name=Lab',
      '-c',
      'user.email=lab@example.invalid',
      'commit',
      '-q',
      '-m',
      'head',
    );
    const head = git('rev-parse', 'HEAD');

    const out = join(work, 'inputs.out');
    bash(steps.find((step) => step.id === 'inputs').run, {
      RUNNER_TEMP: work,
      GITHUB_OUTPUT: out,
      REVISION: head,
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'url.file://' + origin + '.insteadOf',
      GIT_CONFIG_VALUE_0: 'https://github.com/GeekEast/nestjs-101.git',
    });
    // The fingerprints are those of the head's files with the build job of this checkout.
    const list = () =>
      git('ls-tree', '-r', head)
        .split('\n')
        .map((line) => /^(\d+) \w+ ([0-9a-f]+)\t(.*)$/.exec(line))
        .map(([, mode, blob, path]) => ({ mode, blob, path }));
    const read = (blob) => git('cat-file', 'blob', blob);
    const main = snapshot(head, list, read, readFileSync(publisher, 'utf8'));
    assert.deepEqual(outputs(out), {
      api_fingerprint: main.api.fingerprint,
      web_fingerprint: main.web.fingerprint,
    });
    assert.notEqual(main.api.fingerprint, snapshot(head, list, read).api.fingerprint);
    // Nothing of the head was checked out.
    assert.deepEqual(readdirSync(work).sort(), ['head.git', 'inputs.out', 'origin']);
    assert.ok(existsSync(join(work, 'head.git', 'HEAD')));
    assert.ok(!existsSync(join(work, 'head.git', 'Dockerfile')));

    // A stand-in for Docker that hands out a prepared archive and records what it is asked.
    const block = Buffer.alloc(512);
    block.write('app/main.js', 0, 'latin1');
    block.write(
      '0000644\0' + '0000000\0' + '0000000\0' + '00000000005\0' + '00000000000\0',
      100,
      'latin1',
    );
    block.fill(' ', 148, 156);
    block.write('0', 156, 'latin1');
    block.write('ustar\0' + '00', 257, 'latin1');
    let sum = 0;
    for (const byte of block) sum += byte;
    block.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'latin1');
    const data = Buffer.alloc(512);
    data.write('hello');
    writeFileSync(join(work, 'image.tar'), Buffer.concat([block, data, Buffer.alloc(1024)]));
    const inspected = [
      { Id: 'x', Created: 'now', Architecture: 'amd64', Os: 'linux', Config: { Cmd: ['run'] } },
    ];
    writeFileSync(join(work, 'inspect.json'), JSON.stringify(inspected));
    fake(
      join(work, 'bin'),
      'docker',
      'echo "$*" >> "' +
        work +
        '/docker.calls"\ncase "$*" in\nimage*) cat "' +
        work +
        '/inspect.json";;\ncreate*) echo "container-$2";;\nexport*) cat "' +
        work +
        '/image.tar";;\nesac\n',
    );
    mkdirSync(join(work, 'preview'));
    const second = join(work, 'content.out');
    bash(steps.find((step) => step.id === 'content').run, {
      PATH: join(work, 'bin') + delimiter + process.env.PATH,
      RUNNER_TEMP: work,
      GITHUB_OUTPUT: second,
    });
    async function* archive() {
      yield readFileSync(join(work, 'image.tar'));
    }
    const expected = content(await manifest(archive()), settings(inspected[0]));
    assert.deepEqual(outputs(second), { api_content: expected, web_content: expected });
    assert.deepEqual(readFileSync(join(work, 'docker.calls'), 'utf8').trim().split('\n'), [
      'load -q -i ' + work + '/preview/review.tar',
      'image inspect review:app',
      'create review:app',
      'export container-review:app',
      'rm container-review:app',
      'image inspect review:web',
      'create review:web',
      'export container-review:web',
      'rm container-review:web',
    ]);
    assert.match(
      readFileSync(join(work, 'content', 'api.txt'), 'utf8'),
      /^\{.*\}\nfile 0644 0:0 "app\/main\.js" 5 /,
    );
  },
);

test(
  'the script writes, reports and removes a record through Git and the GitHub API',
  { skip: process.platform === 'win32' },
  (t) => {
    const { root, remote, git } = repositories(t);
    // Git and the API are redirected to a local repository and to a file with the answer.
    writeFileSync(
      join(root, 'gitconfig'),
      '[url "file://' +
        remote +
        '"]\n\tinsteadOf = https://github.com/GeekEast/nestjs-101.git\n',
    );
    fake(
      join(root, 'bin'),
      'gh',
      // It reads its input as gh does. A stand-in that exits without reading can end before
      // the caller has written, and the caller then fails with EPIPE now and then.
      'cat > /dev/null\necho "$*" >> "' +
        root +
        '/gh.calls"\nfor last; do :; done\ncase "$*" in\n*comments*) echo "[[]]";;\n*) own="' +
        root +
        '/pull-${last##*/}.json"; if [ -f "$own" ]; then cat "$own"; else cat "' +
        root +
        '/pull.json"; fi;;\nesac\n',
    );
    // What GitHub answers for every pull request, and for one of them alone.
    const state = (pr) => writeFileSync(join(root, 'pull.json'), JSON.stringify(pr));
    const answer = (number, pr) =>
      writeFileSync(join(root, 'pull-' + number + '.json'), JSON.stringify(pr));
    const start = (mode, env = {}, script = 'preview-shadow') => {
      rmSync(join(root, 'output'), { force: true });
      rmSync(join(root, 'summary'), { force: true });
      const printed = execFileSync(
        process.execPath,
        ['scripts/platform/' + script + '.mjs', mode],
        {
          encoding: 'utf8',
          stdio: 'pipe',
          env: {
            ...process.env,
            PATH: join(root, 'bin') + delimiter + process.env.PATH,
            GIT_CONFIG_GLOBAL: join(root, 'gitconfig'),
            GITHUB_OUTPUT: join(root, 'output'),
            GITHUB_STEP_SUMMARY: join(root, 'summary'),
            GH_TOKEN: 'read-only-token',
            PREVIEW_STATE_TOKEN: 'not-a-real-token',
            NUMBER: '7',
            REVISION: sha(5),
            ...env,
          },
        },
      );
      return [
        printed,
        existsSync(join(root, 'output')) ? readFileSync(join(root, 'output'), 'utf8') : '',
      ];
    };
    const images = {
      API_FINGERPRINT: hex(10),
      API_CONTENT: hex(100),
      API_DIGEST: 'sha256:' + hex(1),
      API_PUSHED: 'true',
      WEB_FINGERPRINT: hex(20),
      WEB_CONTENT: hex(200),
      WEB_DIGEST: 'sha256:' + hex(2),
      WEB_PUSHED: 'false',
    };
    state(pull());
    assert.throws(() => start('verify-writer'));
    assert.throws(() => start('retire', { PREVIEW_STATE_TOKEN: '' }));
    const [printed, written] = start('record', images);
    // The header that carries the token is masked before Git can print it.
    const basic = Buffer.from('x-access-token:not-a-real-token').toString('base64');
    assert.equal(printed, '::add-mask::' + basic + '\n');
    assert.match(
      written,
      /^report<<([0-9a-f-]{36})\n<!-- careflow-preview-record -->\n[\s\S]*\n\1\nwrong<<([0-9a-f-]{36})\n\n\2\n$/,
    );
    assert.match(written, /\| API image \| built it: no earlier record \| not applicable \|/);
    // The Web tag existed, and no record vouches for it. Its entry gets no content.
    assert.match(
      written,
      /\| Web image \| built it: no earlier record \| not applicable\. The tag of this head already existed and no record vouches for what it holds\./,
    );
    assert.deepEqual(JSON.parse(git('show', 'preview-state:' + file(7))).release.web, {
      revision: sha(5),
      fingerprint: hex(20),
      digest: 'sha256:' + hex(2),
    });
    assert.doesNotMatch(readFileSync(join(root, 'summary'), 'utf8'), /careflow-preview-record/);
    assert.throws(() => start('verify-writer'));
    assert.deepEqual(JSON.parse(git('show', 'preview-state:' + file(7))).release.api, {
      revision: sha(5),
      fingerprint: hex(10),
      digest: 'sha256:' + hex(1),
      content: hex(100),
    });
    assert.equal(git('log', '-1', '--format=%an', 'preview-state'), 'careflow-preview');

    // The next run has an equal fingerprint and other content.
    const [, second] = start('record', {
      ...images,
      API_CONTENT: hex(101),
      API_DIGEST: 'sha256:' + hex(3),
    });
    assert.match(second, /\nwrong<<([0-9a-f-]{36})\napi\n\1\n$/);
    assert.match(second, /Wrong reuse prediction for the API image/);

    // A missing value writes nothing and fails.
    const before = git('rev-parse', 'preview-state');
    assert.throws(() => start('record', { ...images, WEB_DIGEST: '' }), /Expected a Git SHA/);
    assert.throws(() => start('record', { ...images, NUMBER: '7;x' }), /Invalid PR number/);
    // Only a plain yes or no says who pushed a tag.
    for (const [name, value] of [
      ['API_PUSHED', ''],
      ['WEB_PUSHED', 'yes'],
      ['API_PUSHED', '2026-12-25T09:05:00+00:00'],
    ])
      assert.throws(
        () => start('record', { ...images, [name]: value }),
        RegExp('Expected true or false in ' + name),
      );
    assert.equal(git('rev-parse', 'preview-state'), before);

    // A second pull request gets a record of its own.
    answer(8, pull({ number: 8 }));
    start('record', { ...images, NUMBER: '8' });
    const tracked = () => {
      const all = git('ls-tree', '-r', '--name-only', 'preview-state').split('\n');
      const records = all.filter((path) => path.startsWith('previews/'));
      const markers = records.map((path) =>
        marker(JSON.parse(git('show', 'preview-state:' + path)).release),
      );
      assert.deepEqual(all, [...records, ...markers].sort());
      return records;
    };
    const wanted = git('show', 'preview-state:' + file(7));
    const summary = () => readFileSync(join(root, 'summary'), 'utf8');
    assert.deepEqual(tracked(), [file(7), file(8)]);

    // Open pull requests keep their records. The cleanup takes no number from its environment.
    start('retire', { NUMBER: '' });
    assert.equal(
      summary(),
      'Preview release record of pull request 7: kept.\n' +
        'Preview release record of pull request 8: kept.\n',
    );

    // Pull request 8 closes, and GitHub does not answer for it. The run fails and names it.
    // Both records stay.
    answer(8, { message: 'Server Error' });
    assert.throws(() => start('retire', { NUMBER: '' }));
    assert.equal(
      summary(),
      'Preview release record of pull request 7: kept.\n' +
        'Preview release record of pull request 8: failed.\n',
    );
    assert.deepEqual(tracked(), [file(7), file(8)]);

    // The next run is a scheduled or a manual one, with no event of a pull request between.
    // GitHub answers again. The record that was left goes, and the one in use stays as it was.
    answer(8, pull({ number: 8, state: 'closed' }));
    start('retire', { NUMBER: '' });
    assert.equal(
      summary(),
      'Preview release record of pull request 7: kept.\n' +
        'Preview release record of pull request 8: removed.\n',
    );
    assert.deepEqual(tracked(), [file(7)]);
    assert.equal(git('show', 'preview-state:' + file(7)), wanted);

    // The last pull request closes, and the branch holds no record.
    state(pull({ state: 'closed' }));
    start('retire');
    assert.equal(summary(), 'Preview release record of pull request 7: removed.\n');
    assert.equal(git('ls-tree', '-r', '--name-only', 'preview-state'), '');
    start('retire');
    assert.equal(summary(), 'No preview release record on the branch.\n');
    const previous = git('rev-parse', 'preview-state');
    start('verify-writer');
    assert.equal(git('rev-parse', 'preview-state^'), previous);
    assert.equal(git('ls-tree', '-r', '--name-only', 'preview-state'), '');

    // The reporting job fails for a wrong prediction and for a missing report.
    state(pull());
    const code = (env) => {
      try {
        start('comment', env);
        return 0;
      } catch (error) {
        return error.status;
      }
    };
    assert.equal(code({ REPORT: 'r', WRONG: '' }), 0);
    assert.match(
      readFileSync(join(root, 'gh.calls'), 'utf8'),
      /--method POST repos\/GeekEast\/nestjs-101\/issues\/7\/comments --input -\n$/,
    );
    assert.equal(code({ REPORT: 'r', WRONG: 'api' }), 1);
    assert.equal(code({ REPORT: '', WRONG: '', RESULTS: 'Jobs: record failure.' }), 1);

    // Switch the same PR to selective mode. Exercise job outputs across the CLI
    // boundary, including the credentialed publisher with local stand-ins.
    const bin = join(root, 'bin');
    const calls = join(root, 'docker.calls');
    const registry = join(root, 'registry');
    writeFileSync(registry, '');
    fake(
      bin,
      'aws',
      [
        'case "$*" in',
        '"ecr get-login-password") echo synthetic;;',
        '*describe-images*)',
        '  for arg; do case "$arg" in imageTag=*) key=${arg#imageTag=};; esac; done',
        '  grep -Fxq "$key" "$REGISTRY" || { echo "(ImageNotFoundException)" >&2; exit 254; }',
        '  echo "sha256:$(echo "$key" | sha256sum | cut -d" " -f1)";;',
        '*) exit 1;;',
        'esac',
      ].join('\n'),
    );
    fake(
      bin,
      'docker',
      [
        'echo "$*" >> "$CALLS"',
        'case "$1" in',
        'login) cat >/dev/null;;',
        'push) echo "${2##*:}" >> "$REGISTRY";;',
        'esac',
      ].join('\n'),
    );
    const publish = (revision, api, web, expected) => {
      state(pull({ head: { repo, sha: revision } }));
      const invoke = (mode, env) => {
        start(
          mode,
          {
            REVISION: revision,
            CALLS: calls,
            REGISTRY: registry,
            REPOSITORY: 'lab.invalid/test',
            ...env,
          },
          'preview-selective',
        );
        return outputs(join(root, 'output'));
      };
      const next = invoke('plan', { HASHES: JSON.stringify({ api, web }) });
      assert.equal(next.build, expected);
      writeFileSync(calls, '');
      const { record } = invoke('publish', { PLAN: next.plan });
      assert.equal(invoke('commit', { RECORD: record }).result, 'written');
      const actual = JSON.parse(git('show', 'preview-state:' + file(7)));
      assert.deepEqual(actual, JSON.parse(record));
      assert.equal(actual.release.head, revision);
      return readFileSync(calls, 'utf8');
    };
    assert.equal(publish(sha(5), hex(1), hex(2), 'both').match(/^push /gm).length, 3);
    assert.equal(publish(sha(6), hex(1), hex(2), 'none'), '');
    const webOnly = publish(sha(7), hex(1), hex(3), 'web');
    assert.match(webOnly, /tag review:web /);
    assert.doesNotMatch(webOnly, /review:app|review:sqs/);
    assert.equal(webOnly.match(/^push /gm).length, 1);
    const latest = JSON.parse(git('show', 'preview-state:' + file(7))).release;
    assert.equal(latest.api.revision, sha(5));
    assert.equal(latest.web.revision, sha(7));
  },
);
