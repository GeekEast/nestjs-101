import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { requirementsFile } from './dev-compatibility.mjs';
import { targets, validateBase } from './dev-promotion.mjs';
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
  const candidate = (target) => {
    const output = join(cwd, target + '.out');
    const summary = join(cwd, target + '.summary');
    execFileSync(
      process.execPath,
      [resolve('scripts/platform/dev-promotion.mjs'), 'candidate'],
      {
        cwd,
        env: {
          ...process.env,
          TARGET: target,
          GITHUB_SHA: head,
          API_READY: '',
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: summary,
        },
        stdio: 'pipe',
      },
    );
    if (target === 'patient') assert.match(readFileSync(summary, 'utf8'), /held for 1 new API/);
    return readFileSync(output, 'utf8').trim();
  };
  for (const target of Object.keys(targets)) {
    assert.equal(candidate(target), 'eligible=' + (target !== 'patient'));
  }
});
