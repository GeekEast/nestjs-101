// Shadow mode of selective preview publishing. Both images are still built and published for
// every head. This script says what a selective publication would have done, checks that
// against the images that were built anyway and keeps the preview release record. It runs from
// main only and never reads files, images or credentials of a pull request.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { components, publisher, snapshot } from '../ci/components.mjs';
import { file, gitStore, publish, retire, serialize } from './preview-record.mjs';

const repository = 'GeekEast/nestjs-101';
const marker = '<!-- careflow-preview-record -->';
const names = Object.keys(components);
const short = (value) => '`' + value.replace(/^sha256:/, '').slice(0, 12) + '`';

// What a selective publication would do with one image, and whether the image that was built
// anyway agrees. `earlier` is the entry of the record on the branch. `now` holds the
// fingerprint of the head and the content of the image built from it.
export function judge(earlier, now) {
  if (!earlier) return { plan: 'build', why: 'no earlier record', check: 'none' };
  // An entry without content names an image that no publication measured. It is no evidence
  // for a reuse and none against one.
  if (earlier.content === undefined)
    return { plan: 'build', why: 'the recorded image is unverified', check: 'none' };
  if (earlier.fingerprint !== now.fingerprint)
    return {
      plan: 'build',
      why: 'inputs changed',
      check: earlier.content === now.content ? 'unchanged' : 'none',
    };
  // Equal inputs must give equal content. Anything else means that the fingerprint misses an
  // input, and a selective publication would have kept an outdated image.
  return { plan: 'reuse', check: earlier.content === now.content ? 'confirmed' : 'wrong' };
}

function row(name, earlier, entry, { plan, why, check }, pushed) {
  const would =
    plan === 'reuse'
      ? 'reused ' + short(earlier.digest) + ' built at ' + short(earlier.revision)
      : 'built it: ' + why;
  const checked = {
    none: 'not applicable',
    unchanged: 'same content as the recorded image although the inputs changed',
    confirmed: 'same content as the recorded image',
    wrong: '**different content from the recorded image**',
  }[check];
  const note = pushed
    ? ''
    : entry.content === undefined
      ? '. The tag of this head already existed and no record vouches for what it holds. It is recorded without a content hash and is no baseline for a reuse'
      : '. The tag of this head already existed, so the earlier image stays';
  return '| ' + [components[name].name, would, checked + note].join(' | ') + ' |';
}

// `now` maps each image to { fingerprint, content, digest, pushed }. `content` is measured on
// the image that this run built. `digest` is what the registry holds under the tag of this
// head. `pushed` says that this run pushed that tag, and only then is the digest the image
// that was measured. It returns the report, the answer of the publication, the verdict for
// each image and the images with a wrong reuse prediction.
export function shadow({ number, head, now }, store, current) {
  // Every value is checked before any of them is compared or written.
  serialize({
    release: {
      number,
      head,
      ...Object.fromEntries(
        names.map((name) => {
          const { fingerprint, digest, content, pushed } = now[name];
          if (typeof pushed !== 'boolean') throw Error('Expected to know who pushed ' + name);
          return [name, { revision: head, fingerprint, digest, content }];
        }),
      ),
    },
  });
  const text = store.read().get(file(number));
  let earlier;
  let unusable = '';
  if (text !== undefined)
    try {
      const release = JSON.parse(text).release;
      if (serialize({ release }) !== text) throw Error('Not in the exact form');
      // A record of another pull request under this path says nothing about this one.
      if (release.number === number) earlier = release;
      else unusable = 'names another pull request and was not used';
    } catch {
      unusable = 'could not be read and was treated as absent';
    }
  const release = { number, head };
  const rows = [];
  const wrong = [];
  const verdicts = {};
  for (const name of names) {
    const { fingerprint, digest, content, pushed } = now[name];
    const verdict = judge(earlier?.[name], now[name]);
    verdicts[name] = verdict;
    if (verdict.check === 'wrong') wrong.push(name);
    // The content measured now belongs to the digest only when this run pushed it. An existing
    // tag keeps its earlier image. A record of this pull request that names that very image at
    // this head still describes it. Otherwise nothing is known about what the image holds.
    const same = earlier?.[name].revision === head && earlier[name].digest === digest;
    release[name] = pushed
      ? { revision: head, fingerprint, digest, content }
      : same
        ? earlier[name]
        : { revision: head, fingerprint, digest };
    rows.push(row(name, earlier?.[name], release[name], verdict, pushed));
  }
  const answer = publish(store, { release }, current);
  const outcome = {
    written: 'Written to `' + file(number) + '` on the `preview-state` branch.',
    stale: 'Not written. The pull request is closed, opted out or at another head.',
    withdrawn: 'Written and removed again. The pull request closed meanwhile.',
    superseded: 'Written, and the pull request has moved to another head since.',
  }[answer];
  const lines = [
    marker,
    '### Preview release record · shadow mode',
    '',
    'Head ' +
      short(head) +
      '. Both images were built and published as before. This only reports what a selective publication would have done.',
    '',
    '| Image | A selective publication would have | Check against the image built now |',
    '|---|---|---|',
    ...rows,
    '',
    'Record: ' + outcome,
  ];
  if (unusable) lines.push('', 'The record on the branch ' + unusable + '.');
  for (const name of wrong)
    lines.push(
      '',
      '**Wrong reuse prediction for the ' +
        components[name].name +
        '.** Its input fingerprint is unchanged, but the image built now differs from the recorded one. A selective publication would have kept an outdated image. Compare the `image-content` artifacts of both runs.',
    );
  return { answer, wrong, verdicts, report: lines.join('\n') + '\n' };
}

// One call of the GitHub API. `body` is sent as the text of a comment.
const gh = (args, body) =>
  JSON.parse(
    execFileSync('gh', ['api', ...args, ...(body ? ['--input', '-'] : [])], {
      input: body ? JSON.stringify({ body }) : undefined,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    }),
  );

// The head of a pull request that is open and opted in, by the rule of the publisher itself.
// An error of the API is never read as a closed pull request.
export function current(number, api = gh) {
  const pr = api(['repos/' + repository + '/pulls/' + number]);
  const eligible = execFileSync(
    process.execPath,
    [join(dirname(fileURLToPath(import.meta.url)), 'eligible-preview.mjs')],
    {
      input: JSON.stringify([pr]),
      encoding: 'utf8',
      stdio: 'pipe',
      env: { ...process.env, REVISION: pr.head.sha },
    },
  );
  return eligible === String(number) ? pr.head.sha : undefined;
}

// The branch on GitHub. The token travels in a header that Git reads from the environment, so
// it appears in no command line and no file.
export function branch(token = process.env.PREVIEW_STATE_TOKEN) {
  if (!token) throw Error('Missing preview state credential');
  const basic = Buffer.from('x-access-token:' + token).toString('base64');
  console.log('::add-mask::' + basic);
  Object.assign(process.env, {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: 'AUTHORIZATION: basic ' + basic,
  });
  return gitStore(
    'https://github.com/' + repository + '.git',
    mkdtempSync(join(tmpdir(), 'careflow-preview-state-')),
  );
}

const number = () => {
  if (!/^[1-9][0-9]{0,8}$/.test(process.env.NUMBER ?? '')) throw Error('Invalid PR number');
  return Number(process.env.NUMBER);
};
const output = (name, value) => {
  const end = randomUUID();
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    name + '<<' + end + '\n' + value + '\n' + end + '\n',
  );
};

// Update the one comment that carries the report, or say in it that no record was written.
export function comment({ number, head, report, results }, api = gh) {
  const body =
    report ||
    [
      marker,
      '### Preview release record · shadow mode',
      '',
      'Head ' +
        short(head) +
        '. **No record was written.** A missing record changes nothing about the preview.',
      '',
      results,
    ].join('\n') + '\n';
  const comments = 'repos/' + repository + '/issues/' + number + '/comments';
  const existing = api(['--paginate', '--slurp', comments + '?per_page=100'])
    .flat()
    .find(
      (c) =>
        c.user.login === 'github-actions[bot]' &&
        c.user.type === 'Bot' &&
        c.body?.startsWith(marker + '\n'),
    );
  if (existing?.body === body) return 'unchanged';
  // Asked last, right before the write. A closure or a removed label leaves the head as it is,
  // so the head alone would let a late report describe a record that the cleanup has removed.
  // A newer head reports for itself.
  if (current(number, api) !== head) return 'skipped';
  if (existing)
    api(['--method', 'PATCH', 'repos/' + repository + '/issues/comments/' + existing.id], body);
  else api(['--method', 'POST', comments], body);
  return existing ? 'updated' : 'created';
}

// Remove every record whose pull request is closed or no longer opted in. Nothing of the event
// that started the run is read: the branch says which pull requests have a record. A record
// that cannot be decided is left, and the others are still looked at.
export function sweep(store, current) {
  const answers = [];
  for (const path of store.read().list().sort()) {
    const number = Number(/^previews\/pr-([1-9][0-9]{0,8})\.json$/.exec(path)?.[1]);
    if (!number) {
      answers.push({ path, answer: 'ignored' });
      continue;
    }
    try {
      answers.push({ number, answer: retire(store, number, current) });
    } catch (error) {
      answers.push({ number, answer: 'failed', error });
    }
  }
  return answers;
}

// The runner's own Node runs this, and it may not know `import.meta.main` yet.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  const { REVISION: head } = process.env;
  if (mode === 'fingerprints') {
    // Git reads the objects of the head from GIT_DIR. The build job comes from this checkout.
    const now = snapshot(head, undefined, undefined, readFileSync(publisher, 'utf8'));
    for (const name of names) {
      if (now[name].error) throw Error('No fingerprint for ' + name + ': ' + now[name].error);
      console.log(name + '_fingerprint=' + now[name].fingerprint);
    }
  } else if (mode === 'record') {
    const env = (name) => process.env[name.toUpperCase()] ?? '';
    const flag = (name) => {
      if (!['true', 'false'].includes(env(name)))
        throw Error('Expected true or false in ' + name.toUpperCase());
      return env(name) === 'true';
    };
    const now = Object.fromEntries(
      names.map((name) => [
        name,
        {
          fingerprint: env(name + '_fingerprint'),
          content: env(name + '_content'),
          digest: env(name + '_digest'),
          pushed: flag(name + '_pushed'),
        },
      ]),
    );
    const result = shadow({ number: number(), head, now }, branch(), current);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, result.report.replace(marker + '\n', ''));
    output('report', result.report);
    output('wrong', result.wrong.join(' '));
  } else if (mode === 'verify-writer') {
    branch().verifyWriter();
    console.log('Verified preview state writer on an empty tree.');
  } else if (mode === 'retire') {
    const answers = sweep(branch(), current);
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      answers.length
        ? answers
            .map(({ number, path, answer }) =>
              number
                ? 'Preview release record of pull request ' + number + ': ' + answer + '.\n'
                : 'Not a preview release record: `' + path + '`. It was left as it is.\n',
            )
            .join('')
        : 'No preview release record on the branch.\n',
    );
    // A record that could not be decided stays, and the run says so.
    for (const { error } of answers)
      if (error) {
        console.error(error);
        process.exitCode = 1;
      }
  } else if (mode === 'comment') {
    const { REPORT: report, RESULTS: results, WRONG: wrong } = process.env;
    console.log(comment({ number: number(), head, report, results }));
    // The run turns red where a reader looks, and the preview itself has already been enabled.
    if (wrong || !report) process.exitCode = 1;
  } else throw Error('Expected fingerprints, record, retire, verify-writer or comment');
}
