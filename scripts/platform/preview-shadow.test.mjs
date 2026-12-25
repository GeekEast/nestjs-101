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
import { file, gitStore, retire, serialize } from './preview-record.mjs';
import { comment, current, judge, shadow } from './preview-shadow.mjs';

const sha = (n) => n.toString(16).padStart(40, '0');
const hex = (n) => n.toString(16).padStart(64, '0');
// One image as a run sees it. A new build always gets a new digest.
const built = (inputs, files, digest, old = false) => ({
  fingerprint: hex(inputs),
  content: hex(files),
  digest: 'sha256:' + hex(digest),
  old,
});
const entry = (head, image) => ({
  revision: sha(head),
  fingerprint: image.fingerprint,
  digest: image.digest,
  content: image.content,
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
      return { tip: at, get: (path) => seen.get(path) };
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
});

test('each run reports its prediction, checks it and records what was really published', () => {
  const store = memory();
  let head = 1;
  const current = () => sha(head);
  const run = (now, at = head) => shadow({ number: 7, head: sha(at), now }, store, current);
  const recorded = () => JSON.parse(store.get(file(7))).release;
  const rows = (report) =>
    report.split('\n').filter((line) => /^\| (API|Web) image/.test(line));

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

  // The same head again. Its tags exist, so the digests are the earlier ones and the record
  // keeps describing those images.
  const before = store.get(file(7));
  result = run({ api: { ...api, old: true }, web: { ...web, old: true } });
  assert.deepEqual(result.wrong, []);
  assert.equal(store.get(file(7)), before);
  assert.match(rows(result.report)[0], /same content as the recorded image\. The tag of this/);
  assert.match(result.report, /so the earlier image stays/);
  // A rebuild of one commit that differs is reported like any other wrong prediction.
  result = run({ api: { ...api, content: hex(999), old: true }, web });
  assert.deepEqual(result.wrong, ['api']);
  assert.equal(store.get(file(7)), before);

  // A run for a head that is no longer current writes nothing.
  result = run({ api: built(1, 1, 7), web: built(2, 2, 8) }, 2);
  assert.equal(result.answer, 'stale');
  assert.match(result.report, /Record: Not written\./);
  assert.equal(store.get(file(7)), before);

  // A value that is no digest is refused before anything is written.
  head = 4;
  assert.throws(() => run({ api: { ...api, digest: '' }, web }), /Expected a Git SHA/);
  assert.throws(() => run({ api, web: { ...web, content: undefined } }), /Expected a Git SHA/);
  assert.equal(store.get(file(7)), before);

  // A tag that existed without a record: the content comes from a new build, and the report says so.
  const empty = memory();
  result = shadow(
    { number: 7, head: sha(4), now: { api: { ...api, old: true }, web } },
    empty,
    current,
  );
  assert.match(rows(result.report)[0], /The content was measured on a new build \|$/);
  assert.doesNotMatch(rows(result.report)[1], /tag of this head/);

  // A record that cannot be read counts as absent and is replaced.
  for (const text of ['{', '{"release":{}}', serialize({ release: recorded() }).trim()]) {
    const broken = memory();
    broken.set(file(7), text);
    result = shadow({ number: 7, head: sha(4), now: { api, web } }, broken, current);
    assert.match(result.report, /could not be read and was treated as absent/);
    assert.equal(result.verdicts.api.why, 'no earlier record');
    assert.equal(JSON.parse(broken.get(file(7))).release.head, sha(4));
  }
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
// part of them. With `blind` set it misses the `hidden` part, as a wrong allowlist would.
function history(seed, blind) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const real = (commit, image) => commits[commit][image];
  const print = (commit, image) =>
    real(commit, image).listed * 1000 + (blind ? 0 : real(commit, image).hidden);
  const files = (commit, image) =>
    real(commit, image).listed * 1000 + real(commit, image).hidden;
  const commits = [{ api: { listed: 1, hidden: 1 }, web: { listed: 2, hidden: 1 } }];
  const tags = new Map();
  const store = memory();
  let open = true;
  let builds = 0;
  const seen = { confirmed: 0, wrong: 0, missed: 0, untruthful: 0, false: 0 };
  const current = () => (open ? sha(commits.length - 1) : undefined);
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
    // A publication of any commit. Both images are built. A tag that exists keeps its digest.
    () => {
      const commit = Math.floor(next() * commits.length);
      const now = {};
      for (const image of ['api', 'web']) {
        const tag = image + commit;
        const old = tags.has(tag);
        if (!old) tags.set(tag, (builds += 1));
        now[image] = built(print(commit, image), files(commit, image), tags.get(tag), old);
      }
      const text = store.get(file(7));
      const earlier = text && JSON.parse(text).release;
      const result = shadow({ number: 7, head: sha(commit), now }, store, current);
      for (const image of ['api', 'web']) {
        const { plan, check } = result.verdicts[image];
        if (plan !== 'reuse') continue;
        const then = Number.parseInt(earlier[image].revision, 16);
        const same = JSON.stringify(real(then, image)) === JSON.stringify(real(commit, image));
        if (check === 'confirmed') seen[same ? 'confirmed' : 'missed'] += 1;
        else seen[same ? 'false' : 'wrong'] += 1;
      }
      if (result.answer !== 'written') return;
      // The record names images that were built from the files of the revision it names.
      const release = JSON.parse(store.get(file(7))).release;
      for (const image of ['api', 'web']) {
        const from = Number.parseInt(release[image].revision, 16);
        if (release[image].content !== hex(files(from, image))) seen.untruthful += 1;
        if (release[image].digest !== 'sha256:' + hex(tags.get(image + commit)))
          seen.untruthful += 1;
      }
    },
  ];
  for (let step = 0; step < 30; step += 1) pick(events)();
  return seen;
}

test('generated histories confirm a reuse only when the real inputs are equal', () => {
  const total = { confirmed: 0, wrong: 0, missed: 0, untruthful: 0, false: 0 };
  for (let seed = 1; seed <= 2000; seed += 1)
    for (const [key, count] of Object.entries(history(seed, false))) total[key] += count;
  // With a fingerprint that sees every input no prediction is wrong.
  assert.ok(total.confirmed > 1000, 'reuses confirmed: ' + total.confirmed);
  assert.deepEqual(
    { ...total, confirmed: 0 },
    { confirmed: 0, wrong: 0, missed: 0, untruthful: 0, false: 0 },
  );
});

test('the generated histories catch a fingerprint that misses an input', () => {
  const total = { confirmed: 0, wrong: 0, missed: 0, untruthful: 0, false: 0 };
  for (let seed = 1; seed <= 2000; seed += 1)
    for (const [key, count] of Object.entries(history(seed, true))) total[key] += count;
  // Every reuse after a hidden change is reported, and none is confirmed.
  assert.ok(total.wrong > 100, 'wrong predictions reported: ' + total.wrong);
  assert.ok(total.confirmed > 100);
  assert.deepEqual([total.missed, total.false, total.untruthful], [0, 0, 0]);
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
    const api = (args, body) => {
      if (args.at(-1).endsWith('/pulls/7')) return pr;
      if (args[0] === '--paginate') return [comments];
      calls.push([args, body]);
      return {};
    };
    return [comment({ number: 7, head: sha(5), ...input }, api), calls];
  };
  const report = marker + '### Preview release record · shadow mode\n\nNew\n';
  assert.deepEqual(post({ report }), [
    'created',
    [[['--method', 'POST', 'repos/GeekEast/nestjs-101/issues/7/comments'], report]],
  ]);
  const own = { id: 31, user: bot, body: marker + 'Old\n' };
  const others = [
    { id: 30, user: { login: 'GeekEast', type: 'User' }, body: marker + 'Mine\n' },
    { id: 32, user: bot, body: '<!-- careflow-private-preview -->\nLink\n' },
  ];
  assert.deepEqual(post({ report }, [...others, own]), [
    'updated',
    [[['--method', 'PATCH', 'repos/GeekEast/nestjs-101/issues/comments/31'], report]],
  ]);
  assert.deepEqual(post({ report }, [{ ...own, body: report }]), ['unchanged', []]);
  // A run for an older head leaves the comment to the run of the current head.
  assert.deepEqual(post({ report }, [own], pull({ head: { repo, sha: sha(6) } })), [
    'skipped',
    [],
  ]);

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

  head = undefined;
  assert.equal(retire(store(), 7, current), 'removed');
  assert.equal(git('ls-tree', '-r', '--name-only', 'preview-state'), '');
});

const workflow = (name) => parse(readFileSync('.github/workflows/' + name, 'utf8'));

test('shadow mode cannot stop, delay or change the preview', () => {
  const { jobs } = workflow('private-preview.yml');
  const shadowJobs = ['inspect', 'record', 'report'];
  assert.deepEqual(Object.keys(jobs), ['gate', 'build', 'publish', 'activate', ...shadowJobs]);
  // No job of the preview waits for a shadow job or reads one.
  for (const name of ['gate', 'build', 'publish', 'activate']) {
    for (const needed of [jobs[name].needs ?? []].flat())
      assert.ok(!shadowJobs.includes(needed), name + ' needs ' + needed);
    assert.doesNotMatch(JSON.stringify(jobs[name]), /needs\.(inspect|record|report)\b/, name);
  }
  assert.deepEqual(jobs.activate.needs, ['gate', 'publish']);
  assert.equal(jobs.activate.if, undefined);

  // The publishing step is as it was, and the added step comes last and cannot fail the job.
  const steps = jobs.publish.steps;
  const push = steps.findIndex((step) => step.name?.startsWith('Publish immutable tags'));
  assert.equal(steps[push].id, undefined);
  assert.equal(steps[push]['continue-on-error'], undefined);
  assert.match(steps[push].run, /publish "preview-\$NUMBER-\$REVISION" review:app\n$/);
  assert.equal(push, steps.length - 2);
  const pushed = steps.at(-1);
  assert.equal(pushed.id, 'pushed');
  assert.equal(pushed['continue-on-error'], true);
  assert.doesNotMatch(pushed.run, /docker|put-image|batch-delete|ecr get-login/);
  assert.deepEqual(Object.keys(jobs.publish.outputs), [
    'api_digest',
    'api_pushed',
    'web_digest',
    'web_pushed',
  ]);
  assert.deepEqual(jobs.publish.permissions, { contents: 'read', 'id-token': 'write' });

  // The report runs whatever happened and only for a pull request that the gate let through.
  assert.equal(jobs.report.if, "always() && needs.gate.outputs.number != ''");
  assert.deepEqual(jobs.report.needs, ['gate', 'inspect', 'publish', 'record']);
  assert.deepEqual(jobs.report.permissions, { contents: 'read', 'pull-requests': 'write' });
  assert.equal(jobs.inspect.if, undefined);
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
  assert.deepEqual(record.permissions, { contents: 'write', 'pull-requests': 'read' });
  assert.deepEqual(record.needs, ['gate', 'inspect', 'publish']);
  assert.doesNotMatch(
    text(record),
    /secrets\.|id-token|aws|docker|artifact|REVISION\b.*fetch|git /,
  );
  assert.deepEqual(
    record.steps.map((step) => step.uses?.split('@')[0] ?? step.run),
    ['actions/checkout', 'node scripts/platform/preview-shadow.mjs record'],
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
  const cleanup = workflow('retire-preview-record.yml');
  assert.deepEqual(cleanup.on, { pull_request_target: { types: ['closed', 'unlabeled'] } });
  assert.deepEqual(cleanup.permissions, {});
  const { retire: job } = cleanup.jobs;
  assert.deepEqual(job.permissions, { contents: 'write', 'pull-requests': 'read' });
  assert.deepEqual(job.steps[0].with, { ref: 'main', 'persist-credentials': false });
  assert.deepEqual(
    job.steps.map((step) => step.uses?.split('@')[0] ?? step.run),
    ['actions/checkout', 'node scripts/platform/preview-shadow.mjs retire'],
  );
  assert.deepEqual(job.steps[1].env, {
    GH_TOKEN: '${{ github.token }}',
    NUMBER: '${{ github.event.number }}',
  });
  assert.doesNotMatch(
    readFileSync('.github/workflows/retire-preview-record.yml', 'utf8'),
    /head\.|head_ref|pull_request\.(title|body)|secrets\.|id-token|docker|aws/,
  );

  // No other job in any workflow can write the branch through this script.
  const writers = [];
  for (const name of readdirSync('.github/workflows'))
    for (const [id, job] of Object.entries(workflow(name).jobs))
      if (/preview-shadow\.mjs (record|retire)|preview-record|preview-state/.test(text(job)))
        writers.push(name + ' ' + id);
  assert.deepEqual(writers, ['private-preview.yml record', 'retire-preview-record.yml retire']);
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
  'the publishing job reports both digests, and a lookup that fails reports none',
  { skip: process.platform === 'win32' },
  (t) => {
    const work = mkdtempSync(join(tmpdir(), 'careflow-shadow-pushed-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const { run } = workflow('private-preview.yml').jobs.publish.steps.at(-1);
    const env = (name) => ({
      PATH: join(work, name) + delimiter + process.env.PATH,
      RUNNER_TEMP: work,
      GITHUB_OUTPUT: join(work, name + '.out'),
      NUMBER: '7',
      REVISION: sha(5),
    });
    fake(
      join(work, 'good'),
      'aws',
      'echo "$*" >> "' +
        work +
        '/calls"\ncase "$*" in\n*imageTag=preview-web-7-*) printf "sha256:' +
        hex(2) +
        '\\t2026-12-25T09:26:00.123000+00:00\\n";;\n*) printf "sha256:' +
        hex(1) +
        '\\t2026-12-24T01:02:03+00:00\\n";;\nesac\n',
    );
    bash(run, env('good'));
    assert.deepEqual(outputs(join(work, 'good.out')), {
      api_digest: 'sha256:' + hex(1),
      api_pushed: '2026-12-24T01:02:03+00:00',
      web_digest: 'sha256:' + hex(2),
      web_pushed: '2026-12-25T09:26:00.123000+00:00',
    });
    const calls = readFileSync(join(work, 'calls'), 'utf8').trim().split('\n');
    assert.equal(calls.length, 2);
    for (const call of calls)
      assert.match(
        call,
        /^ecr describe-images --repository-name careflow-sandbox --image-ids imageTag=preview-(web-)?7-0{39}5 /,
      );

    // An error or an answer that is no digest writes no output for that image.
    for (const [name, script] of [
      ['failing', 'exit 254\n'],
      ['none', 'printf "None\\tNone\\n"\n'],
      ['odd', 'printf "sha256:' + hex(1) + '\\tyesterday; rm -rf\\n"\n'],
    ]) {
      fake(join(work, name), 'aws', script);
      assert.throws(() => bash(run, env(name)), name);
      assert.ok(!existsSync(join(work, name + '.out')), name);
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
        '/docker.calls"\ncase "$*" in\n"image inspect --format"*) echo "$TIME";;\nimage*) cat "' +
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
      TIME: '2026-12-25T09:26:05.098651033Z',
    });
    async function* archive() {
      yield readFileSync(join(work, 'image.tar'));
    }
    const expected = content(await manifest(archive()), settings(inspected[0]));
    assert.deepEqual(outputs(second), {
      api_content: expected,
      api_built: '2026-12-25T09:26:05.098651033Z',
      web_content: expected,
      web_built: '2026-12-25T09:26:05.098651033Z',
    });
    assert.deepEqual(readFileSync(join(work, 'docker.calls'), 'utf8').trim().split('\n'), [
      'load -q -i ' + work + '/preview/review.tar',
      'image inspect review:app',
      'image inspect --format {{.Created}} review:app',
      'create review:app',
      'export container-review:app',
      'rm container-review:app',
      'image inspect review:web',
      'image inspect --format {{.Created}} review:web',
      'create review:web',
      'export container-review:web',
      'rm container-review:web',
    ]);
    assert.match(
      readFileSync(join(work, 'content', 'api.txt'), 'utf8'),
      /^\{.*\}\nfile 0644 0:0 "app\/main\.js" 5 /,
    );

    // A build time that is no time stops the step before it can write a line of output.
    for (const time of ['', 'now\napi_content=' + '0'.repeat(64), '2026 12 25']) {
      rmSync(join(work, 'content'), { recursive: true, force: true });
      rmSync(second, { force: true });
      assert.throws(() =>
        bash(steps.find((step) => step.id === 'content').run, {
          PATH: join(work, 'bin') + delimiter + process.env.PATH,
          RUNNER_TEMP: work,
          GITHUB_OUTPUT: second,
          TIME: time,
        }),
      );
      assert.ok(!existsSync(second), JSON.stringify(time));
    }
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
      'echo "$*" >> "' +
        root +
        '/gh.calls"\ncase "$*" in\n*comments*) echo "[[]]";;\n*) cat "' +
        root +
        '/pull.json";;\nesac\n',
    );
    const state = (pr) => writeFileSync(join(root, 'pull.json'), JSON.stringify(pr));
    const start = (mode, env = {}) => {
      rmSync(join(root, 'output'), { force: true });
      rmSync(join(root, 'summary'), { force: true });
      const printed = execFileSync(
        process.execPath,
        ['scripts/platform/preview-shadow.mjs', mode],
        {
          encoding: 'utf8',
          stdio: 'pipe',
          env: {
            ...process.env,
            PATH: join(root, 'bin') + delimiter + process.env.PATH,
            GIT_CONFIG_GLOBAL: join(root, 'gitconfig'),
            GITHUB_OUTPUT: join(root, 'output'),
            GITHUB_STEP_SUMMARY: join(root, 'summary'),
            GH_TOKEN: 'not-a-real-token',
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
      API_BUILT: '2026-12-25T09:04:59.999999999Z',
      API_DIGEST: 'sha256:' + hex(1),
      API_PUSHED: '2026-12-25T09:05:00.5+00:00',
      WEB_FINGERPRINT: hex(20),
      WEB_CONTENT: hex(200),
      WEB_BUILT: '2026-12-25T09:05:20.05570388Z',
      WEB_DIGEST: 'sha256:' + hex(2),
      WEB_PUSHED: '2026-12-24T09:05:00+00:00',
    };
    state(pull());
    const [printed, written] = start('record', images);
    // The header that carries the token is masked before Git can print it.
    const basic = Buffer.from('x-access-token:not-a-real-token').toString('base64');
    assert.equal(printed, '::add-mask::' + basic + '\n');
    assert.match(
      written,
      /^report<<([0-9a-f-]{36})\n<!-- careflow-preview-record -->\n[\s\S]*\n\1\nwrong<<([0-9a-f-]{36})\n\n\2\n$/,
    );
    assert.match(written, /\| API image \| built it: no earlier record \| not applicable \|/);
    // Only the Web tag is older than the run.
    assert.match(
      written,
      /\| Web image \| built it: no earlier record \| not applicable\. The tag of this head already existed\. The content was measured on a new build \|/,
    );
    assert.doesNotMatch(readFileSync(join(root, 'summary'), 'utf8'), /careflow-preview-record/);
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
    // A time that is missing or odd is no reason to call a tag new.
    for (const [name, value] of [
      ['API_BUILT', ''],
      ['WEB_BUILT', 'now'],
      ['API_PUSHED', 'None'],
      ['WEB_PUSHED', '2026-12-25 09:05:00'],
    ])
      assert.throws(
        () => start('record', { ...images, [name]: value }),
        RegExp('Expected a time in ' + name),
      );
    assert.equal(git('rev-parse', 'preview-state'), before);

    // An open pull request keeps its record. A closed one loses it. An error removes nothing.
    start('retire');
    assert.match(readFileSync(join(root, 'summary'), 'utf8'), /pull request 7: kept\./);
    state({ message: 'Server Error' });
    assert.throws(() => start('retire'));
    assert.equal(git('rev-parse', 'preview-state'), before);
    state(pull({ state: 'closed' }));
    start('retire');
    assert.match(readFileSync(join(root, 'summary'), 'utf8'), /pull request 7: removed\./);
    assert.equal(git('ls-tree', '-r', '--name-only', 'preview-state'), '');
    start('retire');
    assert.match(readFileSync(join(root, 'summary'), 'utf8'), /pull request 7: absent\./);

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
  },
);
