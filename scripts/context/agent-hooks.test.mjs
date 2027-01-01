import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import { guidance } from '../agent-hooks/guidance.mjs';

const rulesFile = 'docs/domain/rules.yaml';
const registry = parse(readFileSync(rulesFile, 'utf8'));
const runner = 'scripts/agent-hooks/run.mjs';

test('Codex keeps context checks separate from the optional Impeccable detector', () => {
  const { hooks } = JSON.parse(readFileSync('.codex/hooks.json', 'utf8'));
  assert.deepEqual(Object.keys(hooks).sort(), ['PostToolUse', 'Stop', 'UserPromptSubmit']);
  assert.equal(hooks.UserPromptSubmit.length, 1);
  assert.equal(hooks.Stop.length, 2);
  assert.equal(hooks.PostToolUse.length, 1);
  for (const event of ['UserPromptSubmit', 'Stop']) {
    const [handler] = hooks[event][0].hooks;
    assert.equal(handler.type, 'command');
    assert.equal(handler.command, 'node "$(git rev-parse --show-toplevel)/' + runner + '"');
    assert.ok(handler.timeout > 0 && handler.timeout <= 15);
  }
  assert.equal(hooks.PostToolUse[0].matcher, 'Edit|Write|apply_patch');
  const launcher = '.agents/skills/impeccable/scripts/impeccable';
  const windows = launcher.replaceAll('/', '\\') + '.cmd';
  for (const group of [hooks.PostToolUse[0], hooks.Stop[1]]) {
    const [handler] = group.hooks;
    assert.equal(handler.type, 'command');
    assert.equal(handler.command, `[ ! -f "${launcher}" ] || "${launcher}" hook`);
    assert.equal(handler.commandWindows, `cmd /c if exist "${windows}" "${windows}" hook`);
    assert.ok(handler.timeout > 0 && handler.timeout <= 30);
  }
});

const claudeSettings = JSON.parse(readFileSync('.claude/settings.json', 'utf8'));

test('Claude Code registers only project hooks and shares the context runner', () => {
  assert.deepEqual(Object.keys(claudeSettings), ['hooks']);
  const { hooks } = claudeSettings;
  assert.deepEqual(Object.keys(hooks).sort(), [
    'PostToolUse',
    'SessionStart',
    'Stop',
    'UserPromptSubmit',
  ]);
  assert.equal(hooks.PostToolUse[0].matcher, 'Edit|Write');
  for (const event of ['UserPromptSubmit', 'Stop']) {
    const [handler] = hooks[event][0].hooks;
    assert.equal(handler.type, 'command');
    assert.equal(handler.command, 'node');
    assert.deepEqual(handler.args, ['${CLAUDE_PROJECT_DIR}/' + runner]);
    assert.ok(handler.timeout > 0 && handler.timeout <= 15);
  }
});

test('Claude design hooks skip absent installs and pass each event to the shared launcher once', (t) => {
  mkdirSync('coverage', { recursive: true });
  const root = mkdtempSync(resolve('coverage', 'design fixture '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const launcher = join(root, '.agents/skills/impeccable/scripts/impeccable');
  mkdirSync(dirname(launcher), { recursive: true });
  const bash =
    process.platform === 'win32'
      ? (process.env.CLAUDE_CODE_GIT_BASH_PATH ??
        resolve(
          execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(),
          '../../../bin/bash.exe',
        ))
      : 'bash';
  const { hooks } = claudeSettings;
  for (const installed of [false, true]) {
    if (installed)
      writeFileSync(launcher, '#!/bin/sh\n[ "$1" = hook ] && cat\n', { mode: 0o755 });
    for (const event of ['SessionStart', 'PostToolUse', 'Stop']) {
      const groups = hooks[event].slice(event === 'Stop' ? 1 : 0);
      const handlers = groups.flatMap((group) => group.hooks);
      assert.equal(handlers.length, 1);
      const input = JSON.stringify({ hook_event_name: event, session_id: 'synthetic' });
      const actual = execFileSync(bash, ['-c', handlers[0].command], {
        cwd: dirname(launcher),
        env: { ...process.env, CLAUDE_PROJECT_DIR: root },
        // An absent launcher exits without reading, so writing to it can fail with EPIPE.
        input: installed ? input : undefined,
        encoding: 'utf8',
      });
      assert.equal(actual, installed ? input : '');
    }
  }
});

test('milestone and decision prompts point to both hand-maintained scope and decision history', () => {
  for (const topic of ['roadmap', 'P0-23G', 'P1-01', 'E06', 'D10', 'review ADRs']) {
    const hint = guidance(topic + ' SYNTHETIC_INPUT', registry);
    assert.match(hint, /docs\/product\/roadmap\.md/);
    assert.match(hint, /Engineering and Design & UX/);
    assert.match(hint, /docs\/decisions\/README\.md/);
    assert.doesNotMatch(hint, /SYNTHETIC_INPUT/);
  }
});

test('build guidance points to the decision and preserves explicit domain matches', () => {
  for (const keyword of ['Bazel', 'monorepo', 'build system', 'CI', 'pnpm', 'GitHub Actions']) {
    const hint = guidance(keyword + ' SYNTHETIC_INPUT', registry);
    assert.match(hint, /docs\/decisions\/0015-web-delivery\.md/);
    assert.match(hint, /docs\/generated\/workspaces\.md/);
    assert.doesNotMatch(hint, /SYNTHETIC_INPUT/);
  }
  assert.equal(guidance('Explain a clinician specialty', registry), '');
  const mixed = guidance('Bazel and BIL-002', registry);
  assert.match(mixed, /0015-web-delivery/);
  assert.match(mixed, /BIL-002/);
});

test('design checks share settings while local consent and binaries stay out of Git', () => {
  const settings = JSON.parse(readFileSync('.impeccable/config.json', 'utf8'));
  assert.equal(settings.hook.enabled, true);
  assert.equal(settings.hook.consent, undefined);
  const privatePaths = [
    '.agents/skills/impeccable/scripts/impeccable',
    '.claude/settings.local.json',
    'CLAUDE.local.md',
    '.impeccable/config.local.json',
    '.impeccable/hook.cache.json',
  ];
  const ignored = execFileSync(
    'git',
    ['check-ignore', '--no-index', ...privatePaths, '.impeccable/config.json'],
    {
      encoding: 'utf8',
    },
  );
  assert.deepEqual(ignored.trim().split(/\r?\n/), privatePaths);
});

test('route English phrases and explicit IDs without echoing a prompt or flooding context', () => {
  const problem = guidance('allow partial refunds SYNTHETIC_INPUT', registry);
  assert.ok(problem.includes(registry['BIL-002'].rule));
  assert.match(problem, /refund_bound/);
  assert.doesNotMatch(problem, /SYNTHETIC_INPUT|EVT-/);
  assert.match(guidance('worker crash after inbox write', registry), /Delivery\.tla/);
  assert.match(guidance('redelivery', registry), /inbox_unique/);
  assert.equal(guidance('Explain a provider', registry), '');
  for (const [id, { rule }] of Object.entries(registry))
    assert.ok(guidance(id.toLowerCase(), registry).includes(rule));
  const broad = guidance('SCH-004 refund rbac booking waiting room outbox', registry);
  assert.match(broad, /SCH-004/);
  assert.equal(broad.match(/\w{3}-\d{3}/g).length, 4);
});

// An isolated repository exercises the real policy against a local base. Keep
// it below the ignored coverage directory so Node finds workspace dependencies.
function checkout(t) {
  mkdirSync('coverage', { recursive: true });
  const root = mkdtempSync(resolve('coverage', 'hook test '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
  for (const name of tracked.filter(Boolean)) {
    if (name.startsWith('.codex/') || name === '.env') continue;
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    copyFileSync(name, file);
  }
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=disabled-hooks',
        '-c',
        'commit.gpgSign=false',
        '-c',
        'user.name=Lab',
        '-c',
        'user.email=lab@example.invalid',
        ...args,
      ],
      { cwd: root, stdio: 'pipe' },
    );
  git('init', '--quiet');
  git('add', '.');
  git('commit', '-qm', 'fixture');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const node = (args, input) =>
    execFileSync(process.execPath, args, { cwd: root, encoding: 'utf8', input });
  const event = (hook_event_name, extra = {}) =>
    JSON.parse(
      node(
        [runner],
        JSON.stringify({
          hook_event_name,
          session_id: 'synthetic',
          ...extra,
        }),
      ),
    );
  const prompt = () => event('UserPromptSubmit', { prompt: 'partial refund' });
  const stop = (active = false) => event('Stop', { stop_hook_active: active });
  return { root, git, node, prompt, stop, event };
}

test('Claude sessions and Codex turns keep independent checkpoints in paths with spaces', (t) => {
  const { root, event } = checkout(t);
  const claude = { session_id: 'claude', cwd: join(root, 'apps'), permission_mode: 'default' };
  const codex = { session_id: 'codex', turn_id: 'synthetic-turn' };
  const prompt = 'Migrate CI to Bazel';
  const submit = (agent) => event('UserPromptSubmit', { ...agent, prompt }).hookSpecificOutput;
  const response = submit(claude);
  assert.match(response.additionalContext, /0015-web-delivery/);
  assert.deepEqual(submit(codex), response);
  writeFileSync(join(root, 'invalid.md'), '[invalid](missing.md)');
  assert.deepEqual(event('Stop', { ...codex, turn_id: 'other' }), {});
  for (const agent of [claude, codex]) {
    assert.equal(event('Stop', { ...agent, stop_hook_active: false }).decision, 'block');
    assert.deepEqual(event('Stop', agent), {});
  }
});

test('check changed turns once and keep unrelated questions, stderr and a second stop out of the loop', (t) => {
  const { root, git, node, prompt, stop } = checkout(t);
  assert.deepEqual(stop(), {});
  const response = prompt().hookSpecificOutput;
  assert.equal(response.hookEventName, 'UserPromptSubmit');
  assert.match(response.additionalContext, /BIL-002/);
  const registryPath = join(root, rulesFile);
  const text = readFileSync(registryPath, 'utf8');
  writeFileSync(registryPath, text.replace(registry['BIL-002'].rule, 'SYNTHETIC_CHANGE'));
  node(['scripts/context.mjs', '--write']);
  git('add', '.');
  git('commit', '-qm', 'rule change without callback');
  const rejected = stop();
  assert.equal(rejected.decision, 'block');
  assert.match(rejected.reason, /BIL-002/);
  assert.match(rejected.reason, /context:policy origin\/main/);
  assert.doesNotMatch(rejected.reason, /SYNTHETIC_CHANGE/);
  assert.deepEqual(stop(), {});
  prompt();
  assert.deepEqual(stop(), {});
  prompt();
  writeFileSync(join(root, 'new.md'), '[broken](missing.md)');
  assert.deepEqual(stop(true), {});
  prompt();
  writeFileSync(join(root, 'another.md'), '[broken](missing.md)');
  assert.equal(stop().decision, 'block');
});

test('a changed private label triggers the read-only hook until context sync refreshes the directory', (t) => {
  const { root, prompt, stop, node } = checkout(t);
  const input = join(root, 'infra/tailscale/ingress/services.yaml');
  const output = join(root, 'docs/generated/environments.md');
  const before = readFileSync(output, 'utf8');
  prompt();
  writeFileSync(
    input,
    readFileSync(input, 'utf8').replaceAll('careflow-dev-web', 'careflow-dev-ui'),
  );
  assert.match(stop().reason, /context:sync/);
  assert.equal(readFileSync(output, 'utf8'), before);
  prompt();
  node(['scripts/context.mjs', '--write']);
  assert.match(readFileSync(output, 'utf8'), /careflow-dev-ui/);
  assert.deepEqual(stop(), {});
});

test('a clean change passes and an unavailable base still gets static validation', (t) => {
  const { root, git, prompt, stop } = checkout(t);
  prompt();
  writeFileSync(join(root, 'new.md'), 'Synthetic change');
  assert.deepEqual(stop(), {});
  git('update-ref', '-d', 'refs/remotes/origin/main');
  prompt();
  writeFileSync(join(root, 'new.md'), 'Synthetic change with different length');
  assert.match(stop().systemMessage, /static context only/);
  prompt();
  writeFileSync(join(root, 'new.md'), '[broken](missing.md)');
  assert.match(stop().reason, /context:check/);
});
