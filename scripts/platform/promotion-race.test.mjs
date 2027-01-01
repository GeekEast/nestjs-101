import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { requirementsFile } from './dev-compatibility.mjs';
import { targets, validateBase } from './dev-promotion.mjs';
import { publishWhenReady } from './release-feedback.mjs';
import { initLabRepo } from './gitops.mjs';

function history(t) {
  const work = mkdtempSync(join(tmpdir(), 'careflow-promotion-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const { repo: cwd, git } = initLabRepo(work);
  function commit(changes) {
    for (const [path, value] of Object.entries(changes)) {
      mkdirSync(join(cwd, dirname(path)), { recursive: true });
      writeFileSync(join(cwd, path), JSON.stringify(value));
      git('add', '--', path);
    }
    git('commit', '-qm', 'Advance lab history');
    return git('rev-parse', 'HEAD');
  }
  return { git, commit, cwd };
}

test('three queued builds cannot overwrite a newer source, peer release or rollback', (t) => {
  const { git, commit } = history(t);
  const patient = targets.patient.file;
  const builds = [1, 2, 3].map((version) => commit({ source: version, [patient]: 0 }));
  const current = builds[2];
  let base = current;
  for (const peer of ['support', 'api', 'clinician']) {
    base = commit({ [targets[peer].file]: current });
    validateBase('patient', current, base, git);
  }
  for (const build of builds.slice(0, -1)) {
    assert.throws(() => validateBase('patient', build, base, git), /Stale build/);
  }
  const selected = commit({ [patient]: current });
  assert.throws(() => validateBase('patient', current, selected, git), /Stale build/);
  const restored = commit({ [patient]: 0 });
  assert.throws(() => validateBase('patient', current, restored, git), /Stale build/);
  commit({ source: 4 });
  const reverted = commit({ source: 3 });
  assert.throws(() => validateBase('support', restored, reverted, git), /Stale build/);
});

test('only the dependent portal waits outside the shared promotion queue', (t) => {
  const { cwd, commit } = history(t);
  const previous = { patient: ['GET /old'], clinician: ['GET /old'], support: ['GET /old'] };
  const revision = commit({ [requirementsFile]: previous });
  const pins = Object.values(targets).map(({ file }) => [file, { revision }]);
  const head = commit({
    ...Object.fromEntries(pins),
    [requirementsFile]: { ...previous, patient: ['GET /old', 'GET /new'] },
  });
  const candidate = (target, gate) => {
    const output = join(cwd, target + gate + '.out');
    const summary = join(cwd, target + gate + '.summary');
    execFileSync(
      process.execPath,
      [resolve('scripts/platform/dev-promotion.mjs'), 'candidate'],
      {
        cwd,
        env: {
          ...process.env,
          TARGET: target,
          RELEASE_GATE: gate,
          GITHUB_SHA: head,
          API_READY: '',
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: summary,
        },
        stdio: 'pipe',
      },
    );
    if (target === 'patient' && gate === 'manual')
      assert.match(readFileSync(summary, 'utf8'), /held for 1 new API/);
    return readFileSync(output, 'utf8').trim();
  };
  for (const target of Object.keys(targets)) {
    assert.equal(
      candidate(target, 'manual'),
      'gated=false\neligible=' + (target !== 'patient'),
    );
    assert.equal(candidate(target, 'all'), 'gated=' + (target !== 'api') + '\neligible=true');
  }
});

test('the real admission command releases the lock on a peer-only change', (t) => {
  const { cwd, commit } = history(t);
  const base = commit({ source: 1 });
  commit({ [targets.clinician.file]: { revision: base } });
  const output = join(cwd, 'admitted.out');
  const run = (final) =>
    execFileSync(process.execPath, [resolve('scripts/platform/dev-promotion.mjs'), 'base'], {
      cwd,
      timeout: 15000,
      stdio: 'pipe',
      env: {
        ...process.env,
        TARGET: 'patient',
        GITHUB_SHA: base,
        ADMITTED_BASE: base,
        GATED: 'true',
        FINAL_ATTEMPT: String(final),
        GITHUB_OUTPUT: output,
      },
    });
  run(false);
  assert.equal(readFileSync(output, 'utf8').trim(), 'retry=true');
  assert.throws(() => run(true), /budget exhausted/);
});

test('an API pin change followed by rollback disqualifies a waiting reader', async (t) => {
  const { git, commit } = history(t);
  const api = { revision: 'a'.repeat(40), digest: 'sha256:' + 'a'.repeat(64) };
  let base = commit({ [targets.api.file]: api });
  const candidate = {
    revision: base,
    digest: 'sha256:' + 'b'.repeat(64),
    api,
    attempt: '00000000-0000-4000-8000-000000000001',
  };
  await assert.rejects(
    publishWhenReady({
      current: () => ({ portal: 'patient', source: 'e'.repeat(40), base, candidate }),
      get: () => undefined,
      git,
      sleep() {
        commit({ [targets.api.file]: { ...api, revision: 'b'.repeat(40) } });
        base = commit({ [targets.api.file]: api });
      },
      enqueue: () => assert.fail('No admission after an API rollback'),
    }),
    /API changed during admission/,
  );
});
