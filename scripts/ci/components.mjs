// Report which image inputs a pull request changes. It reads Git objects and changes nothing.
//
// Three names stay apart. A Git SHA names a commit. An input fingerprint is a hash of the files
// that may enter one image. An image digest names a pushed image and is not known here.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

// The ignore file that Docker applies to a Dockerfile is the list of files that may enter its image.
export const components = {
  api: { name: 'API image', dockerfile: 'Dockerfile' },
  web: { name: 'Web image', dockerfile: 'apps/web/Dockerfile' },
};

export const portals = ['patient', 'clinician', 'support'];
export const splitComponents = {
  api: components.api,
  ...Object.fromEntries(
    portals.map((portal) => [portal, { ...components.web, portal, name: portal + ' image' }]),
  ),
};
export const namesFor = (value) =>
  Object.keys(value && Object.hasOwn(value, 'patient') ? splitComponents : components);

// Matches the isolated checkout in the trusted preview build job and the Bazel inputs.
export function serves(portal, path) {
  const area = /^apps\/web\/src\/([^/]+)/.exec(path)?.[1];
  if (portals.includes(area)) return portal === area;
  if (area === 'main.tsx') return false;
  return portal !== 'support' || !['record', 'room', 'video', 'visits'].includes(area);
}

// Read an ignore file that excludes everything and then allows paths. Any other form throws, so
// an unknown rule ends in a rebuild.
export function allowlist(text) {
  const [first, ...rest] = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
  if (first !== '**') throw Error('The ignore file must start by excluding everything');
  const allowed = rest.map((line) => {
    // A segment of dots would point outside the path that is written.
    if (/(^!|\/)\.+(\/|$)/.test(line)) throw Error('Unsupported ignore rule ' + line);
    const directory = /^!([\w.-]+(?:\/[\w.-]+)*)\/\*\*$/.exec(line);
    if (directory) return (path) => path.startsWith(directory[1] + '/');
    if (!/^!(?:[\w.*-]+\/)*[\w.*-]+$/.test(line) || line.includes('**'))
      throw Error('Unsupported ignore rule ' + line);
    // Docker also keeps everything below an allowed directory.
    const pattern = line.slice(1).replace(/[.]/g, '\\.').replace(/\*/g, '[^/]*');
    const allow = new RegExp('^' + pattern + '(/|$)');
    return (path) => allow.test(path);
  });
  return (path) => allowed.some((allow) => allow(path));
}

// The job that builds the preview images, as it is written in the publisher workflow. It holds
// the build commands, their platform and arguments and the runner. Its text is an input of
// every image, so a changed command changes every fingerprint and nobody has to remember it.
export const publisher = '.github/workflows/private-preview.yml';
export function recipe(workflow) {
  const job = /^ {2}build:\n((?:(?: {4}.*)?\n)+)/m.exec(workflow.replace(/\r\n/g, '\n') + '\n');
  if (!job || !job[1].includes('docker build'))
    throw Error('Missing the build job of the publisher');
  return job[1].replace(/\n+$/, '\n');
}

// `entries` lists every file of one commit as { mode, blob, path }. `read` returns the text of a
// blob. The Dockerfile and the ignore file that applies to it are inputs too. `workflow` is the
// text of the publisher workflow that builds the image. Without it the commit's own copy counts.
export function inputs(entries, read, { dockerfile, portal }, workflow) {
  const find = (path) => entries.find((entry) => entry.path === path);
  const own = find(publisher);
  if (workflow === undefined && !own) throw Error('Missing the build job of the publisher');
  const job = recipe(workflow ?? read(own.blob));
  // Docker prefers the ignore file named after the Dockerfile and reads the root one only when
  // that file is absent. A preferred file with an unknown rule throws below and is not replaced.
  const rules = find(dockerfile + '.dockerignore') ?? find('.dockerignore');
  if (!rules || !find(dockerfile)) throw Error('Missing ' + dockerfile + ' or its ignore file');
  const allow = allowlist(read(rules.blob));
  return entries
    .filter(({ path }) => !portal || serves(portal, path))
    .filter(({ path }) => path === dockerfile || path === rules.path || allow(path))
    .concat({
      mode: 'job',
      blob: createHash('sha256')
        .update(portal ? portal + '\n' + job : job)
        .digest('hex'),
      path: publisher + ' build job',
    })
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

export function fingerprint(files) {
  const hash = createHash('sha256').update('careflow-image-inputs-v1\n');
  for (const { mode, blob, path } of files) hash.update(mode + ' ' + blob + ' ' + path + '\n');
  return hash.digest('hex');
}

function tree(commit) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('Expected a full Git SHA');
  const out = execFileSync('git', ['ls-tree', '-r', '-z', commit], { maxBuffer: 64 << 20 });
  return out
    .toString()
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [, mode, blob, path] = /^(\d+) \w+ ([0-9a-f]+)\t(.*)$/s.exec(line);
      return { mode, blob, path };
    });
}
const blob = (id) => execFileSync('git', ['cat-file', 'blob', id], { encoding: 'utf8' });

// One commit's inputs per component. A commit that cannot be read or parsed has no fingerprint.
export function snapshot(commit, list = tree, read = blob, workflow, targets = components) {
  let entries;
  try {
    entries = list(commit);
  } catch {
    return Object.fromEntries(
      Object.keys(targets).map((key) => [key, { error: 'not available' }]),
    );
  }
  return Object.fromEntries(
    Object.entries(targets).map(([key, component]) => {
      try {
        const files = inputs(entries, read, component, workflow);
        return [key, { files, fingerprint: fingerprint(files) }];
      } catch (error) {
        return [key, { error: error.message }];
      }
    }),
  );
}

// Compare two snapshots of one component. Only equal fingerprints count as unchanged.
export function compare(now, then) {
  if (!then) return { state: 'none' };
  if (now.error || then.error) return { state: 'unknown', reason: now.error ?? then.error };
  if (now.fingerprint === then.fingerprint) return { state: 'same' };
  const before = new Map(then.files.map((file) => [file.path, file.mode + file.blob]));
  const paths = new Set([...before.keys(), ...now.files.map((file) => file.path)]);
  const after = new Map(now.files.map((file) => [file.path, file.mode + file.blob]));
  return {
    state: 'changed',
    files: [...paths].filter((path) => before.get(path) !== after.get(path)).sort(),
  };
}

const short = (sha) => '`' + sha.slice(0, 7) + '`';
// A path or an ignore rule may hold a pipe, a backtick or a line break, and each would break a
// table row. Show a control character as its escape and write every character except letters,
// digits, a slash, a hyphen and a space as a character reference, which Markdown never reads as
// structure.
const text = (value) =>
  value
    .replace(/\p{Cc}/gu, (character) => JSON.stringify(character).slice(1, -1))
    .replace(/[^A-Za-z0-9/ -]/gu, (character) => '&#' + character.codePointAt(0) + ';');
const unknown = (reason) => 'unknown: ' + text(reason);
function cell({ state, reason, files }) {
  if (state === 'none') return 'not compared';
  if (state === 'same') return 'same inputs';
  if (state === 'unknown') return unknown(reason);
  const shown = files.slice(0, 3).map((file) => '<code>' + text(file) + '</code>');
  return 'changed: ' + shown.join(', ') + (files.length > 3 ? ' and more' : '');
}

export function report({ head, base, previous }, snapshots, targets = components) {
  const lines = [
    '### Image inputs',
    '',
    'Read only. Nothing is built, reused or deployed from this report.',
    '',
    '| Image | Input fingerprint at ' +
      short(head) +
      ' | Against base ' +
      short(base) +
      ' | ' +
      (previous ? 'Against previous head ' + short(previous) : 'Against previous head') +
      ' | Within this pull request |',
    '|---|---|---|---|---|',
  ];
  for (const [key, { name }] of Object.entries(targets)) {
    const now = snapshots.head[key];
    const earlier = compare(now, snapshots.previous?.[key]);
    const verdict =
      earlier.state === 'same' ? 'could reuse the previous image' : 'needs a build';
    lines.push(
      '| ' +
        [
          name,
          now.error ? unknown(now.error) : '`' + now.fingerprint.slice(0, 12) + '`',
          cell(compare(now, snapshots.base[key])),
          cell(earlier),
          verdict,
        ].join(' | ') +
        ' |',
    );
  }
  lines.push(
    '',
    'A Git SHA names a commit. An input fingerprint hashes the Dockerfile, the ignore file that Docker applies to it, every file that file admits and the build job of the preview publisher. An image digest names a pushed image and is not known here.',
    '',
    'The allowlist applies to a build from a checked-out tree, which is how every image is built. A build from a Git address would ignore it, and a fingerprint is no evidence for such a build.',
  );
  return lines.join('\n') + '\n';
}

if (import.meta.main) {
  const { HEAD: head, BASE: base, PREVIOUS: previous } = process.env;
  // A first push has no previous head, and GitHub then sends zeros.
  const earlier =
    /^[0-9a-f]{40}$/.test(previous ?? '') && !/^0+$/.test(previous) ? previous : '';
  const targets = process.env.SPLIT_PORTALS === 'true' ? splitComponents : components;
  const inspect = (revision) => snapshot(revision, tree, blob, undefined, targets);
  console.log(
    report(
      { head, base, previous: earlier },
      {
        head: inspect(head),
        base: inspect(base),
        previous: earlier ? inspect(earlier) : undefined,
      },
      targets,
    ),
  );
}
