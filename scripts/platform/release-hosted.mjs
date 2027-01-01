// Trusted main only. Never execute scripts from a candidate branch.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { targets, validateBase } from './dev-promotion.mjs';
import { checkCompatibility } from './dev-compatibility.mjs';
import { preparePromotion, slot } from './release-feedback.mjs';

const sha = /^[0-9a-f]{40}$/;
const { TARGET: portal, GITHUB_SHA: revision, DIGEST: digest } = process.env;
const output = (text) => appendFileSync(process.env.GITHUB_OUTPUT, text + '\n');
const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', timeout: 30000 }).trimEnd();
const branch = 'refs/heads/dev-candidates/' + portal;
const tip = () => git('ls-remote', 'origin', branch).split('\t')[0];
const pin = (base) => JSON.parse(git('cat-file', 'blob', base + ':' + targets.api.file));
function compatible(base) {
  validateBase(portal, revision, base, git);
  checkCompatibility({ target: portal, revision, base, targets, git });
}

export function peerOnly(target, from, to, read = git) {
  validateBase(target, from, to, read);
  assert.ok(
    !read(
      'log',
      '--first-parent',
      '-1',
      '--format=%H',
      from + '..' + to,
      '--',
      targets.api.file,
    ),
    'API changed during admission',
  );
}

function writeCandidate(data) {
  const write = (input, ...args) =>
    execFileSync('git', args, { input, encoding: 'utf8' }).trim();
  const old = tip();
  if (old) {
    assert.match(old, sha);
    git('fetch', '--no-tags', 'origin', old);
  }
  const blob = write(JSON.stringify(data) + '\n', 'hash-object', '-w', '--stdin');
  const tree = write('100644 blob ' + blob + '\tcandidate.json\n', 'mktree');
  const source = git(
    '-c',
    'user.name=CareFlow Dev',
    '-c',
    'user.email=actions@users.noreply.github.com',
    'commit-tree',
    tree,
    ...(old ? ['-p', old] : []),
    '-m',
    'Observe ' + portal + ' ' + revision,
  );
  assert.match(source, sha);
  git(
    '-c',
    'credential.helper=',
    '-c',
    'credential.helper=!gh auth git-credential',
    'push',
    'origin',
    source + ':' + branch,
  );
  return source;
}

export function parameter({ Name }) {
  const response = JSON.parse(
    execFileSync(
      'aws',
      [
        'ssm',
        'get-parameter',
        '--name',
        Name,
        '--region',
        'ap-southeast-2',
        '--output',
        'json',
        '--no-cli-pager',
      ],
      { encoding: 'utf8', timeout: 20000 },
    ),
  );
  const p = response.Parameter;
  if (typeof p.LastModifiedDate === 'string')
    p.LastModifiedDate = Date.parse(p.LastModifiedDate) / 1000;
  return response;
}

async function observe() {
  slot(portal, true);
  assert.match(digest, /^sha256:[0-9a-f]{64}$/);
  let base = git('rev-parse', 'HEAD');
  const deadline = Date.now() + 600000;
  // A new API can still be building. No global lock or PR exists during this wait.
  while (true) {
    validateBase(portal, revision, base, git);
    if (process.env.PREVIOUS_BASE) peerOnly(portal, process.env.PREVIOUS_BASE, base);
    try {
      compatible(base);
      break;
    } catch (error) {
      if (Date.now() >= deadline || !error.message.includes(' in the pinned API')) throw error;
      await delay(15000);
      git('fetch', '--no-tags', 'origin', 'main');
      base = git('rev-parse', 'FETCH_HEAD');
    }
  }
  const candidate = { revision, digest, attempt: randomUUID(), api: pin(base) };
  const source = writeCandidate({ portal, base, candidate });
  const request = { portal, base, candidate, source, dev: true };
  console.log('Waiting for', portal, 'candidate', source, 'on', base);
  while (Date.now() < deadline) {
    const result = parameter({ Name: slot(portal, true) });
    if (
      preparePromotion(
        () => result,
        () => request,
      )
    ) {
      assert.equal(tip(), source, 'Candidate superseded');
      output('source=' + source + '\nbase=' + base + '\nversion=' + result.Parameter.Version);
      return;
    }
    await delay(10000);
  }
  throw Error(
    'No fresh readiness for this attempt. Check Kargo and the observer before republishing.',
  );
}

export function guard(base) {
  const {
    CANDIDATE_SOURCE: source,
    ADMITTED_BASE: expected,
    EVIDENCE_VERSION: version,
  } = process.env;
  slot(portal, true);
  assert.equal(base, expected);
  assert.match(source, sha);
  compatible(base);
  const data = JSON.parse(git('cat-file', 'blob', source + ':candidate.json'));
  const candidate = { revision, digest, attempt: data.candidate.attempt, api: pin(base) };
  assert.deepEqual(data, { portal, base, candidate });
  const recheck = preparePromotion(
    (input) => {
      const response = parameter(input);
      assert.equal(String(response.Parameter.Version), version, 'Evidence replaced');
      return response;
    },
    () => {
      assert.equal(tip(), source, 'Candidate superseded');
      return { dev: true, source, portal, base, candidate };
    },
  );
  assert.ok(recheck, 'Missing or expired release evidence');
  return recheck;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await observe();
