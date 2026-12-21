import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';

// Check scripts deterministically. Reviewers decide whether Latin text is English.
const disallowed = /[\p{Letter}--\p{Script=Latin}]|[\u3000-\u303f\uff01-\uff60]/v;

export function languageErrors(label, text) {
  const errors = [];
  for (const [index, line] of text.split(/\r\n?|\n/).entries()) {
    if (disallowed.test(line))
      errors.push(label + ':' + (index + 1) + ' expected English text');
  }
  return errors;
}

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });

export function repositoryErrors() {
  const errors = [];
  for (const file of git('ls-files', '-z').split('\0').filter(Boolean)) {
    errors.push(...languageErrors(JSON.stringify(file) + ' (path)', file));
    // Do not follow links outside the checkout or inspect binary assets.
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    const bytes = readFileSync(file);
    if (!bytes.includes(0))
      errors.push(...languageErrors(JSON.stringify(file), bytes.toString('utf8')));
  }
  return errors;
}

function reviewErrors({ pull_request: pr }) {
  const errors = [
    ...languageErrors('PR title', pr.title),
    ...languageErrors('PR body', pr.body ?? ''),
  ];
  const { base, head } = pr;
  if (![base.sha, head.sha].every((sha) => /^[a-f0-9]{40}$/.test(sha)))
    throw new Error('Invalid PR revision');
  const messages = git('log', '--format=%H%n%B', '-z', base.sha + '..' + head.sha, '--');
  for (const entry of messages.split('\0').filter(Boolean)) {
    errors.push(...languageErrors('Commit ' + entry.slice(0, 12), entry.slice(41)));
  }
  return errors;
}

if (import.meta.main) {
  const errors = process.argv.includes('--pr')
    ? reviewErrors(JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')))
    : repositoryErrors();
  if (errors.length) {
    for (const error of errors.slice(0, 30)) console.error(error);
    console.error(errors.length + ' English-only policy violations');
    process.exitCode = 1;
  } else console.log('English-only script check passed.');
}
