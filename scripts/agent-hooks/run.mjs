import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { guidance } from './guidance.mjs';

const root = resolve(import.meta.dirname, '../..');
const git = (...args) =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 1500,
  }).trimEnd();
const digest = (text) => createHash('sha256').update(text).digest('hex');

// A prompt may start with unrelated edits. Detect a change during this turn
// without persisting filenames, file contents, prompts or transcripts.
function snapshot() {
  const status = git(
    '--no-optional-locks',
    'status',
    '--porcelain=v1',
    '-z',
    '--no-renames',
    '--untracked-files=all',
  );
  const metadata = status
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const stat = lstatSync(join(root, entry.slice(3)), { throwIfNoEntry: false });
      return [entry, stat?.size, stat?.mtimeMs];
    });
  return digest(JSON.stringify([git('rev-parse', 'HEAD'), metadata]));
}

function checkpoint(event) {
  if (!event.session_id) return;
  const key = digest(JSON.stringify([root, event.session_id, event.turn_id]));
  return join(tmpdir(), 'careflow-turn-' + key);
}

async function submit(event, file) {
  if (file) {
    const state = snapshot();
    rmSync(file, { force: true });
    writeFileSync(file, state, { flag: 'wx', mode: 0o600 });
  }
  const { parse } = await import('yaml');
  const registry = parse(readFileSync(join(root, 'docs/domain/rules.yaml'), 'utf8'));
  const text = guidance(event.prompt, registry);
  return text
    ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } }
    : {};
}

function stop(event, file) {
  if (!file) return {};
  let before;
  try {
    before = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
  rmSync(file, { force: true });
  if (event.stop_hook_active || before === snapshot()) return {};

  let mode = ['--policy', 'origin/main'];
  try {
    git('merge-base', 'origin/main', 'HEAD');
  } catch {
    mode = ['--check'];
  }
  // Run the same read-only gate as CI. Never pass raw stderr back as a prompt.
  const result = spawnSync(process.execPath, ['scripts/context.mjs', ...mode], {
    cwd: root,
    encoding: 'utf8',
    timeout: 8000,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  if (
    result.error ||
    result.status === null ||
    /ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND/.test(result.stderr)
  )
    return {
      systemMessage:
        'CareFlow context check unavailable. Check local dependencies and run the PR policy manually.',
    };
  const command = mode.length === 2 ? 'pnpm context:policy origin/main' : 'pnpm context:check';
  if (result.status !== 0) {
    const changedRule = result.stderr.match(
      /\b([A-Z]{3}-\d{3}) changed\. Add or update a tagged regression test/,
    );
    const detail = changedRule
      ? 'A tagged test callback must change for ' + changedRule[1] + '.'
      : result.stderr.includes('Stale context:')
        ? 'Review the generated diff after pnpm context:sync.'
        : 'Check the rule registry, test evidence, links and ADRs.';
    return {
      decision: 'block',
      reason:
        'CareFlow context validation failed. ' +
        detail +
        ' Run ' +
        command +
        ' to inspect diagnostics. Address only issues within this task or report the limitation. Preserve unrelated edits.',
    };
  }
  return mode.length === 2
    ? {}
    : {
        systemMessage:
          'CareFlow checked static context only. Fetch origin/main to compare policy.',
      };
}

async function run(event) {
  if (event.hook_event_name === 'UserPromptSubmit' && typeof event.prompt === 'string')
    return submit(event, checkpoint(event));
  if (event.hook_event_name === 'Stop') return stop(event, checkpoint(event));
  return {};
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  process.stdout.write(JSON.stringify(await run(input)));
} catch {
  process.stdout.write(
    JSON.stringify({
      systemMessage: 'CareFlow hooks unavailable. See docs/engineering/context.md for setup.',
    }),
  );
}
