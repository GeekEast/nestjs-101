// Keep one release record per pull request on a branch of its own. A record names the head it
// describes and, for each image, the Git SHA it was built from, its input fingerprint and its
// digest. An entry also holds a hash of the content of that image without timestamps, but only
// when the publication that wrote it measured the very image behind the digest.
// formal/preview/Release.tla checks the order of the steps.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { namesFor } from '../ci/components.mjs';

export const file = (number) => 'previews/pr-' + number + '.json';
// The Git directory generator consumes only these validated identifiers.
// The empty file makes the directory visible to Git. Never parse a previous
// JSON file to find it, even during repair or cleanup.
export const marker = (release) =>
  [
    'rollouts',
    release.number,
    release.head,
    ...namesFor(release).map((name) => release[name].digest.slice(7)),
    'ready',
  ].join('/');
const owner = (path) => /^rollouts\/([1-9][0-9]{0,8})\//.exec(path)?.[1];

const exact = (value, keys) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).sort().join() === [...keys].sort().join();

// `RegExp.test()` turns its input into text, so a list with one valid entry would pass.
const matches = (pattern, value) => typeof value === 'string' && pattern.test(value);

// Both the audit record and the rollout marker originate from this checked value.
export function serialize(record) {
  const images = namesFor(record?.release);
  if (!exact(record, ['release']) || !exact(record.release, ['number', 'head', ...images]))
    throw Error('Expected a release with a number, a head and one entry per image');
  const { number, head } = record.release;
  if (!Number.isSafeInteger(number) || number < 1 || number > 999999999)
    throw Error('Expected a pull request number');
  if (!matches(/^[0-9a-f]{40}$/, head)) throw Error('Expected a full Git SHA as the head');
  const release = { number, head };
  for (const image of images) {
    const entry = record.release[image];
    const keys = ['revision', 'fingerprint', 'digest'];
    const verified = exact(entry, [...keys, 'content']);
    if (!verified && !exact(entry, keys))
      throw Error(
        'Expected a revision, a fingerprint, a digest and at most a content for ' + image,
      );
    const { revision, fingerprint, digest, content } = entry;
    if (
      !matches(/^[0-9a-f]{40}$/, revision) ||
      !matches(/^[0-9a-f]{64}$/, fingerprint) ||
      !matches(/^sha256:[0-9a-f]{64}$/, digest) ||
      (verified && !matches(/^[0-9a-f]{64}$/, content))
    )
      throw Error(
        'Expected a Git SHA, an input fingerprint, an image digest and a content hash for ' +
          image,
      );
    release[image] = verified
      ? { revision, fingerprint, digest, content }
      : { revision, fingerprint, digest };
  }
  return JSON.stringify({ release }, null, 2) + '\n';
}

// `current(number)` returns the head of a pull request that is open and opted in, and nothing
// otherwise. `store.read()` returns the branch as it is now. `store.write()` succeeds only on
// that tip. The tip is read before the pull request is asked. A late publication that asks
// first can pass with an old head and then replace a newer record.
//
// The answer tells the caller what it may do next.
// - `stale`: nothing was written, because the pull request is closed or at another head.
// - `written`: the record is on the branch and the pull request was at this head when it was
//   asked last. Only this answer allows the caller to activate or announce the preview.
// - `withdrawn`: the pull request closed after the write, and the record is gone again.
// - `superseded`: the record is on the branch, and the pull request is no longer at this head.
//   The publication of its current head replaces the record, and the cleanup of a closure
//   removes it. The caller announces nothing.
export function publish(store, record, current, attempts = 10) {
  const content = serialize(record);
  const { number, head } = record.release;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const branch = store.read();
    if (current(number) !== head) return 'stale';
    // A record that is already there is committed again. The new tip makes the remote reject
    // a cleanup that saw the pull request closed and has not pushed yet.
    if (!store.write(branch, file(number), content, 'Record preview ' + number + ' at ' + head))
      continue;
    // The pull request may have closed after the check, and its cleanup may have found nothing.
    let now = current(number);
    if (now === undefined) {
      if (retire(store, number, current, attempts) !== 'kept') return 'withdrawn';
      // It reopened before the cleanup asked, so the record stayed.
      now = current(number);
    }
    return now === head ? 'written' : 'superseded';
  }
  throw Error('The branch moved on every attempt');
}

// Remove the record of a pull request that is closed or no longer opted in.
export function retire(store, number, current, attempts = 10) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const branch = store.read();
    if (current(number) !== undefined) return 'kept';
    // A damaged or oversized JSON blob must not have to be read to retire it.
    const present =
      branch.list?.().includes(file(number)) ?? branch.get(file(number)) !== undefined;
    if (!present) return 'absent';
    if (store.write(branch, file(number), undefined, 'Remove preview ' + number))
      return 'removed';
  }
  throw Error('The branch moved on every attempt');
}

// The branch in a Git repository. `directory` is an empty folder for a bare working copy. A
// commit is pushed without force on the tip that was read, so the remote rejects it when
// another writer came first.
export function gitStore(remote, directory, branch = 'preview-state') {
  const ref = 'refs/heads/' + branch;
  const identity = { NAME: 'careflow-preview', EMAIL: 'careflow-preview@careflow.invalid' };
  const raw = (args, options) =>
    execFileSync('git', ['-c', 'core.hooksPath=' + join(directory, 'no-hooks'), ...args], {
      cwd: directory,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      ...options,
      env: {
        ...process.env,
        GIT_INDEX_FILE: join(directory, 'index'),
        GIT_AUTHOR_NAME: identity.NAME,
        GIT_AUTHOR_EMAIL: identity.EMAIL,
        GIT_COMMITTER_NAME: identity.NAME,
        GIT_COMMITTER_EMAIL: identity.EMAIL,
      },
    });
  const git = (args, options) => raw(args, options).trim();
  const remoteTip = () => git(['ls-remote', remote, ref]).split('\t')[0];
  git(['init', '-q', '--bare']);
  return {
    read() {
      let tip = '';
      if (remoteTip()) {
        git(['fetch', '-q', remote, '+' + ref + ':refs/tip']);
        tip = git(['rev-parse', 'refs/tip']);
      }
      const paths = tip
        ? raw(['ls-tree', '-r', '--name-only', '-z', tip]).split('\0').filter(Boolean)
        : [];
      return {
        tip,
        get(path) {
          if (!paths.includes(path)) return undefined;
          return raw(['cat-file', 'blob', tip + ':' + path]);
        },
        // Sweep each PR once, even if a damaged branch has only its marker.
        list() {
          return [
            ...new Set(
              paths.map((path) => {
                const number = owner(path);
                return number ? file(number) : path;
              }),
            ),
          ];
        },
      };
    },
    verifyWriter() {
      const state = this.read();
      if (!state.tip || state.list().length)
        throw Error('Expected an existing empty state branch');
      const tree = git(['rev-parse', state.tip + '^{tree}']);
      const commit = git([
        'commit-tree',
        tree,
        '-p',
        state.tip,
        '-m',
        'Verify preview state writer',
      ]);
      git(['push', '-q', remote, commit + ':' + ref]);
    },
    write({ tip }, path, text, message) {
      git(tip ? ['read-tree', tip] : ['read-tree', '--empty']);
      const number = /^previews\/pr-([1-9][0-9]{0,8})\.json$/.exec(path)?.[1];
      if (!number) throw Error('Invalid record path');
      const prefix = 'rollouts/' + number + '/';
      const previous = raw(['ls-files', '-z', '--', prefix]).split('\0').filter(Boolean);
      const remove = (name) => '0 ' + '0'.repeat(40) + '\t' + name;
      const add = (name, input) =>
        '100644 ' + git(['hash-object', '-w', '--stdin'], { input }) + '\t' + name;
      const edits = previous.map(remove);
      if (text === undefined) edits.push(remove(path));
      else {
        const record = JSON.parse(text);
        if (serialize(record) !== text || file(record.release.number) !== path)
          throw Error('Invalid record for ' + path);
        edits.push(add(path, text), add(marker(record.release), ''));
      }
      // One tree, one commit and one fast-forward check for both paths.
      git(['update-index', '-z', '--index-info'], { input: edits.join('\0') + '\0' });
      const commit = git([
        'commit-tree',
        git(['write-tree']),
        ...(tip ? ['-p', tip] : []),
        '-m',
        message,
      ]);
      try {
        git(['push', '-q', remote, commit + ':' + ref]);
        return true;
      } catch (error) {
        // Rejected because another writer moved the branch: the caller reads again. Any other
        // failure is reported as it is.
        if (remoteTip() !== tip) return false;
        throw error;
      }
    },
  };
}
