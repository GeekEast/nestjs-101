import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { validatePR, targets, matchingRun, mergePromotion } from './dev-promotion.mjs';
import { preparePromotion } from './release-feedback.mjs';
import {
  addedRequirements,
  checkCompatibility,
  checkOperations,
  requirementsFile,
} from './dev-compatibility.mjs';

function sample(target) {
  const repo = 'owner/project';
  const base = 'a'.repeat(40),
    head = 'b'.repeat(40),
    revision = 'c'.repeat(40),
    digest = 'sha256:' + 'd'.repeat(64);
  const ref = (ref, sha) => ({ repo: { full_name: repo }, ref, sha });
  const pr = {
    state: 'open',
    draft: false,
    user: { login: 'github-actions[bot]' },
    base: ref('main', base),
    head: ref(targets[target].branch, head),
  };
  const { file } = targets[target];
  const state = {
    tree: 'f'.repeat(40),
    parent: base,
    blob: JSON.stringify({ revision, digest }, null, 2) + '\n',
    mode: '100644',
    changes: file + '\0',
    since: '',
  };
  const read = (cmd, ...args) => {
    switch (cmd) {
      case 'rev-parse':
        assert.deepEqual(args, [head + '^{tree}']);
        return state.tree;
      case 'merge-base':
        assert.deepEqual(args, ['--is-ancestor', revision, base]);
        return '';
      case 'show':
        return state.parent;
      case 'log':
        return '';
      case 'diff':
        return args.at(-1) === head ? state.changes : state.since;
      case 'ls-tree':
        return state.mode + ' blob abc';
      case 'cat-file':
        assert.deepEqual(args, ['blob', head + ':' + file]);
        return state.blob;
      default:
        throw Error('Unexpected git call');
    }
  };
  const expected = { target, repo, base, head, revision, digest, bot: 'careflow-test[bot]' };
  return { pr, state, read, expected, check: () => validatePR(pr, expected, read) };
}

test('Dev promotions can follow a peer release and only a peer release', () => {
  for (const key of Object.keys(targets)) {
    const { state, check } = sample(key);
    check();
    state.since = targets[key === 'api' ? 'patient' : 'api'].file + '\0';
    check();
    state.since = Object.keys(targets)
      .filter((name) => name !== key)
      .map((name) => targets[name].file + '\0')
      .join('');
    check();
    for (const file of [
      targets[key].file,
      'apps/api/src/main.ts',
      '.github/workflows/cloud.yml',
    ]) {
      state.since = file + '\0';
      assert.throws(check);
    }
  }
});

test('the standalone portal requirements match the checked-in API contract', () => {
  const required = JSON.parse(readFileSync(requirementsFile, 'utf8'));
  assert.deepEqual(Object.keys(required).sort(), ['clinician', 'patient', 'support']);
  const document = JSON.parse(readFileSync('apps/api/openapi.json', 'utf8'));
  for (const [portal, operations] of Object.entries(required)) {
    assert.ok(operations.length > 0);
    checkOperations(portal, operations, document);
  }
});

function releases() {
  const revision = 'a'.repeat(40);
  const base = 'b'.repeat(40);
  const api = { revision: 'c'.repeat(40), digest: 'sha256:' + '0'.repeat(64) };
  const portal = { revision: 'd'.repeat(40) };
  const schema = 'apps/api/openapi.json';
  const existing = { '/continuity': { get: { operationId: 'list' } } };
  const added = { '/new': { post: { operationId: 'new' } } };
  const old = { patient: ['GET /continuity'], clinician: [], support: [] };
  const files = {
    [api.revision]: { [schema]: { paths: { ...existing, ...added } } },
    [revision]: {
      [schema]: { paths: {} },
      [requirementsFile]: { ...old, patient: [...old.patient, 'POST /new'] },
    },
    [portal.revision]: { [schema]: { paths: existing }, [requirementsFile]: old },
    [base]: Object.fromEntries(
      Object.entries(targets).map(([name, { file }]) => [file, name === 'api' ? api : portal]),
    ),
  };
  function git(command, arg, path, file) {
    if (command === 'ls-tree') return Object.hasOwn(files[arg], file) ? 'blob' : '';
    assert.equal(command, 'cat-file');
    const [commit, key] = path.split(':');
    return JSON.stringify(files[commit][key]);
  }
  return {
    files,
    added: (target) => addedRequirements({ target, revision, base, targets, git }),
    api,
    revision,
    portal,
    schema,
    check(target, confirmation, publishing = true) {
      checkCompatibility({ target, revision, base, git, targets, publishing, confirmation });
    },
  };
}

test('hold the dependent reader only, even if Git has already promoted the new API', () => {
  const { check, api, revision, files, schema, added } = releases();
  assert.deepEqual(added('patient'), ['POST /new']);
  assert.deepEqual(added('support'), []);
  assert.deepEqual(added('clinician'), []);
  check('support');
  check('clinician');
  const ready = [revision, api.revision, api.digest, Date.now()];
  check('patient', ready.join('/'));
  for (const value of [
    undefined,
    [...ready, 'extra'].join('/'),
    ...ready.map((_, i) =>
      ready.with(i, i === 3 ? Date.now() - 31 * 60 * 1000 : 'x').join('/'),
    ),
    ready.with(3, Date.now() + 60000).join('/'),
  ])
    assert.throws(() => check('patient', value), /healthy API/);
  delete files[api.revision][schema].paths['/new'];
  assert.throws(() => check('patient', ready.join('/')), /patient needs POST/);
  assert.throws(() => check('patient', undefined, false), /patient needs POST/);
});

test('reject API rollback behind an active portal including before the first manifest', () => {
  const { check, files, revision, portal, schema } = releases();
  assert.throws(() => check('api', undefined, false), /patient needs GET/);
  delete files[portal.revision][requirementsFile];
  assert.throws(() => check('api'), /patient needs GET/);
  assert.throws(() => check('patient'), /healthy API/);
  files[revision][schema] = files[portal.revision][schema];
  files[revision][requirementsFile].patient = ['GET /continuity'];
  check('api');
  check('patient');
});

test('allow the configured app and reject unrelated bots', () => {
  const { pr, check } = sample('api');
  pr.user.login = 'careflow-test[bot]';
  check();
  pr.user.login = 'untrusted[bot]';
  assert.throws(check);
});

test('reject fork, user edits, stale base or head, extra changes, links and a different published pin', () => {
  for (const mutate of [
    ({ pr }) => (pr.head.repo.full_name = 'fork/project'),
    ({ pr }) => (pr.user.login = 'other'),
    ({ pr }) => (pr.head.ref = targets.api.branch),
    ({ pr }) => (pr.head.sha = 'e'.repeat(40)),
    ({ pr }) => (pr.base.sha = 'f'.repeat(40)),
    ({ pr }) => (pr.base.ref = 'prod'),
    ({ pr }) => (pr.draft = true),
    ({ state }) => (state.parent += ' other'),
    ({ state }) => (state.mode = '120000'),
    ({ state }) => (state.changes += 'another-file\0'),
    ({ state }) => (state.blob = state.blob.replace('dddd', 'aaaa')),
    ({ state }) => (state.blob = state.blob.replace('cccc', 'aaaa')),
    ({ state }) => (state.blob = state.blob.replace('{', '{"extra":1,')),
  ]) {
    const fixture = sample('patient');
    mutate(fixture);
    assert.throws(fixture.check);
  }
});

test('successful dispatches, unrelated actors, forks and other revisions cannot unlock a merge', () => {
  const expected = { head: 'e'.repeat(40), repo: 'owner/project', bot: 'release[bot]' };
  const run = {
    head_sha: expected.head,
    head_repository: { full_name: expected.repo },
    actor: { login: expected.bot },
    event: 'pull_request',
    conclusion: 'success',
  };
  const invalid = [
    { ...run, event: 'workflow_dispatch' },
    { ...run, actor: { login: 'someone' } },
    { ...run, head_sha: 'f'.repeat(40) },
    { ...run, head_repository: { full_name: 'fork/project' } },
  ];
  assert.equal(matchingRun(invalid, expected), undefined);
  assert.equal(matchingRun([...invalid, run], expected), run);
});

function publisher(target = 'support') {
  const { pr, read, expected, state } = sample(target);
  const sha = 'e'.repeat(40);
  Object.assign(pr, { number: 227, merged: false, merge_commit_sha: sha });
  const commit = {
    sha,
    parents: [{ sha: expected.base }, { sha: expected.head }],
    tree: { sha: state.tree },
  };
  const jobs = ['verify', 'offline', 'bazel-gate'].map((name) => ({
    name,
    conclusion: 'success',
  }));
  const writes = [],
    waits = [];
  const fixture = {
    expected,
    pr,
    state,
    commit,
    jobs,
    writes,
    waits,
    accept() {
      Object.assign(pr, { state: 'closed', merged: true });
      return { merged: true, sha };
    },
    put: () => fixture.accept(),
    request,
    runHttp: () =>
      mergePromotion({ ...expected, number: pr.number }, undefined, read, (ms) =>
        waits.push(ms),
      ),
    run: (api = request, beforeMerge) =>
      mergePromotion({ ...expected, number: pr.number, beforeMerge }, api, read, (ms) =>
        waits.push(ms),
      ),
  };
  function request(path, body) {
    if (path === 'pulls/227') return pr;
    if (path === 'git/commits/' + sha) return commit;
    if (
      path ===
      'actions/workflows/dev-promotion.yml/runs?event=pull_request&head_sha=' + expected.head
    )
      return {
        workflow_runs: [
          {
            id: 1,
            head_sha: expected.head,
            event: 'pull_request',
            status: 'completed',
            head_repository: { full_name: expected.repo },
            actor: { login: expected.bot },
            conclusion: 'success',
          },
        ],
      };
    if (path === 'actions/runs/1/jobs') return { jobs };
    assert.equal(path, 'pulls/227/merge');
    assert.deepEqual(body, { sha: expected.head, merge_method: 'merge' });
    writes.push(body);
    return fixture.put();
  }
  return fixture;
}

function fail(status) {
  throw Object.assign(Error('GitHub HTTP ' + status), { status });
}

test('a changed SSM observation stops a second merge request after an ambiguous gateway reply', async () => {
  const f = publisher('patient');
  const { revision, digest, base, target: portal } = f.expected;
  const api = { revision: 'e'.repeat(40), digest: 'sha256:' + '8'.repeat(64) };
  const attempt = '00000000-0000-4000-8000-000000000001';
  const source = 'f'.repeat(40);
  const observedAt = Date.now();
  const Value = JSON.stringify({
    schema: 1,
    portal,
    source,
    base,
    attempt,
    image: { revision, digest },
    api,
    observedAt,
    ready: true,
  });
  let version = 1;
  const before = preparePromotion(
    ({ Name }) => ({
      Parameter: {
        Name,
        Version: version,
        Type: 'String',
        Value,
        LastModifiedDate: observedAt / 1000,
      },
    }),
    () => ({ portal, source, base, candidate: { revision, digest, api, attempt } }),
  );
  assert.equal(typeof before, 'function');
  f.put = () => {
    version++;
    fail(502);
  };
  await assert.rejects(f.run(undefined, before), /evidence changed/);
  assert.equal(f.writes.length, 1);
});

test('a retry refreshes the private readiness check before another merge attempt', async () => {
  const f = publisher('patient');
  f.put = () => fail(502);
  const { check, api, revision } = releases();
  let attempts = 0;
  await assert.rejects(
    f.run(undefined, () => {
      const time = ++attempts === 1 ? Date.now() : Date.now() - 31 * 60000;
      check('patient', [revision, api.revision, api.digest, time].join('/'));
    }),
    /healthy API/,
  );
  assert.equal(attempts, 2);
  assert.equal(f.writes.length, 1);
});

test('a non-JSON gateway reply after a successful PUT still confirms the original merge', async (t) => {
  const f = publisher();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const prefix = 'https://api.github.com/repos/' + process.env.GITHUB_REPOSITORY + '/';
    assert.ok(url.startsWith(prefix));
    const path = url.slice(prefix.length);
    if (options.method === 'PUT') {
      assert.equal(path, 'pulls/227/merge');
      f.request(path, JSON.parse(options.body));
      return new globalThis.Response('Bad Gateway', { status: 502 });
    }
    assert.equal(options.method, 'GET');
    return globalThis.Response.json(f.request(path));
  });
  assert.equal(await f.runHttp(), f.commit.sha);
  assert.equal(f.writes.length, 1);
  assert.deepEqual(f.waits, [1000]);
});

test('only gateway errors retry the pinned merge, with bounded exponential backoff', async () => {
  for (const target of Object.keys(targets)) {
    const f = publisher(target);
    const errors = [502, 503, 504];
    f.put = () => (errors.length ? fail(errors.shift()) : f.accept());
    assert.equal(await f.run(), f.commit.sha);
    assert.deepEqual(f.waits, [1000, 2000, 4000]);
    assert.equal(f.writes.length, 4);
  }
  for (const status of [401, 403, 405, 409, 422, 429, 500, 502]) {
    const f = publisher();
    f.put = () => fail(status);
    await assert.rejects(f.run(), { status });
    assert.equal(f.writes.length, status === 502 ? 4 : 1);
    assert.equal(f.waits.length, status === 502 ? 3 : 0);
  }
});

test('a lost merge response, even on the last attempt, has one effect across replays', async () => {
  for (const attempt of [1, 4]) {
    const f = publisher();
    f.put = () => {
      if (f.writes.length === attempt) f.accept();
      fail(502);
    };
    assert.equal(await f.run(), f.commit.sha);
    assert.equal(await f.run(), f.commit.sha);
    assert.equal(f.writes.length, attempt);
  }
});

test('a timed out PUT is reconciled without replaying the write', async () => {
  for (const applied of [false, true]) {
    const f = publisher();
    f.put = () => {
      if (applied) f.accept();
      throw Error('timeout');
    };
    if (applied) assert.equal(await f.run(), f.commit.sha);
    else await assert.rejects(f.run(), /timeout/);
    assert.equal(f.writes.length, 1);
  }
});

test('a failed reconciliation read never triggers a blind second merge', async () => {
  const f = publisher();
  f.put = () => {
    f.accept();
    fail(502);
  };
  let unavailable = true;
  const sha = await f.run((path, body) => {
    if (f.writes.length && unavailable) {
      unavailable = false;
      fail(504);
    }
    return f.request(path, body);
  });
  assert.equal(sha, f.commit.sha);
  assert.deepEqual(f.waits, [1000, 2000]);
  assert.equal(f.writes.length, 1);
});

test('recovery rejects another merge, closed proposals and drift during backoff', async () => {
  for (const mutate of [
    (f) => {
      f.accept();
      f.commit.parents.reverse();
    },
    (f) => {
      f.accept();
      f.commit.tree.sha = '0'.repeat(40);
    },
    (f) => {
      f.accept();
      f.pr.head.sha = '0'.repeat(40);
    },
    (f) => {
      f.pr.state = 'closed';
    },
    (f) => {
      f.pr.base.sha = '0'.repeat(40);
    },
    (f) => {
      f.pr.head.sha = '0'.repeat(40);
    },
    (f) => {
      f.state.blob += ' ';
    },
    (f) => {
      f.jobs.pop();
    },
    (f) => {
      f.jobs[0].conclusion = 'failure';
    },
  ]) {
    const f = publisher();
    f.put = () => {
      mutate(f);
      fail(503);
    };
    await assert.rejects(f.run(), assert.AssertionError);
    assert.equal(f.writes.length, 1);
  }
});

test('only single-record PRs use the focused pull request checks. Infrastructure still needs approval', () => {
  const workflow = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
  const pins = ['api', 'patient', 'clinician', 'support'].map((k) => targets[k].file);
  for (const name of ['verify', 'cloud', 'bazel'])
    assert.deepEqual(workflow(name).on.pull_request['paths-ignore'], pins);
  const checks = workflow('dev-promotion');
  assert.deepEqual(Object.keys(checks.on), ['pull_request']);
  assert.deepEqual(checks.permissions, { contents: 'read' });
  assert.deepEqual(checks.jobs.validate.strategy.matrix.check, [
    'verify',
    'offline',
    'bazel-gate',
  ]);
  assert.deepEqual(checks.on.pull_request.paths, pins);
  assert.equal(checks.jobs.validate.if, 'github.event.pull_request.changed_files == 1');
  assert.match(checks.jobs.validate.name, /changed_files == 1 && matrix.check/);
  assert.doesNotMatch(JSON.stringify(checks), /secrets\.|pull_request_target|id-token/);
  const { publish, admit, retry, last } = workflow('publish-cloud').jobs;
  const { propose, observe } = workflow('release-attempt').jobs;
  assert.equal(propose.permissions.actions, 'read');
  assert.equal(propose.environment, 'dev-promotion');
  const caller = workflow('publish-web').jobs.portals;
  assert.match(caller.with.api_ready, /inputs\.api_ready/);
  const guard = propose.steps.findIndex((s) => s.env?.API_READY);
  assert.ok(guard >= 0 && guard < propose.steps.findIndex((s) => s.id === 'app'));
  assert.match(propose.steps[guard].run, /dev-promotion\.mjs base/);
  assert.match(propose.steps[guard].env.API_READY, /inputs\.api_ready/);
  const required = workflow('publish-cloud').on.workflow_call.secrets;
  assert.deepEqual(Object.keys(caller.secrets).sort(), Object.keys(required).sort());
  for (const key of ['PROMOTION_CLIENT_ID', 'PROMOTION_PRIVATE_KEY']) {
    assert.equal(required[key].required, true);
    assert.equal(caller.secrets[key], '${{ secrets.' + key + ' }}');
    assert.ok(!JSON.stringify(publish).includes(key));
  }
  assert.equal(publish.environment, undefined);
  assert.equal(
    propose.steps.find((s) => s.id === 'proposal').with.token,
    '${{ steps.app.outputs.token }}',
  );
  assert.equal(publish.permissions.actions, undefined);
  assert.equal(propose.permissions['id-token'], 'write');
  assert.equal(observe.concurrency, undefined);
  assert.equal(observe.permissions.contents, 'read');
  assert.equal(
    observe.steps.find((s) => s.id === 'app').with['permission-pull-requests'],
    undefined,
  );
  assert.equal(retry.if, "needs.admit.outputs.retry == 'true'");
  assert.equal(last.with.final_attempt, true);
  assert.match(propose.if, /inputs.gated && needs.observe.result == 'success'/);
  assert.equal(propose.concurrency.group, 'careflow-dev-promotion');
  assert.deepEqual(propose.concurrency, {
    group: 'careflow-dev-promotion',
    queue: 'max',
    'cancel-in-progress': false,
  });
  assert.equal(workflow('publish-cloud').concurrency.queue, 'max');
  assert.equal(admit.if, "needs.publish.outputs.eligible == 'true'");
  assert.equal(publish.outputs.eligible, '${{ steps.candidate.outputs.eligible }}');
  assert.match(publish.steps.at(-1).run, /dev-promotion\.mjs candidate/);
  assert.equal(publish.steps[0].with['fetch-depth'], 0);
  assert.equal(propose.steps.at(-1).env.API_READY, '${{ inputs.api_ready }}');
  assert.equal(
    propose.steps.at(-1).env.HEAD_SHA,
    '${{ steps.proposal.outputs.pull-request-head-sha }}',
  );
  assert.equal(workflow('dev-terraform').jobs.apply.environment, 'dev-apply');
});

test('the Preview-only merge title holds only Dev publication for that push', () => {
  const load = (name) => parse(readFileSync('.github/workflows/' + name + '.yml', 'utf8'));
  const web = load('publish-web').jobs;
  const hold =
    "(github.event_name != 'push' || (github.event.head_commit.message && !startsWith(github.event.head_commit.message, '[preview-only] ')))";
  for (const entry of [load('publish-cloud').jobs.publish, web.select]) {
    assert.ok(entry.if.startsWith("github.ref == 'refs/heads/main' && " + hold));
  }
  assert.equal(web.portals.needs, 'select');
  for (const workflow of ['verify', 'cloud', 'bazel', 'private-preview']) {
    assert.doesNotMatch(JSON.stringify(load(workflow)), /\[preview-only\]/);
  }
});
