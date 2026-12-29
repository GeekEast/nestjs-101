// Only main runs these commands. The untrusted build receives just a component selection.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  components,
  namesFor,
  splitComponents,
  publisher,
  snapshot,
} from '../ci/components.mjs';
import { file, marker, publish, serialize } from './preview-record.mjs';
import { branch, current } from './preview-shadow.mjs';

const image = (name) => (name === 'api' ? 'review:app' : 'review:' + name);
const validDigest = (value) => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);

// A legacy head tag alone cannot prove which recipe produced its digest. Bind the
// immutable tag to the PR, component, original build revision and trusted inputs.
export const tag = (number, name, entry) =>
  (name === 'api' ? 'preview-' : 'preview-' + (name === 'web' ? name : name[0]) + '-') +
  number +
  '-' +
  entry.revision +
  '-' +
  entry.fingerprint;

export function fingerprints(inputs) {
  return Object.fromEntries(
    namesFor(inputs).map((name) => [
      name,
      inputs[name].fingerprint ?? randomBytes(32).toString('hex'),
    ]),
  );
}

function baseline(state, number) {
  const text = state.get(file(number));
  if (!text) return;
  try {
    const record = JSON.parse(text);
    if (serialize(record) !== text || record.release.number !== number) return;
    if (state.get(marker(record.release)) === '') return record.release;
  } catch {
    // An incomplete record is never evidence for skipping a build.
  }
}

export function plan(state, number, head, hashes, lookup) {
  const previous = baseline(state, number);
  const result = { number, head };
  for (const name of namesFor(hashes)) {
    const entry = previous?.[name];
    const fingerprint = hashes[name];
    if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw Error('Invalid ' + name + ' fingerprint');
    result[name] = { revision: head, fingerprint };
    if (!entry || entry.fingerprint !== fingerprint) continue;
    const digest = lookup(tag(number, name, entry));
    if (digest === undefined) continue;
    if (digest !== entry.digest)
      throw Error('Unexpected digest for immutable ' + name + ' tag');
    result[name] = entry;
  }
  return result;
}

export function selection(plan) {
  const names = namesFor(plan);
  const build = names.filter((name) => !plan[name].digest);
  if (plan.patient) return build.length ? 'split:' + build.join(',') : 'none';
  return build.length === names.length ? 'both' : (build[0] ?? 'none');
}

// A missing immutable tag can be filled only if this run built its image.
// Recheck all tags after pushing. Never advance the record on a partial publication.
export function deliver(plan, emulator, lookup, push) {
  const names = namesFor(plan);
  const { number, head } = plan;
  const release = { number, head };
  const sqs = 'preview-sqs-' + emulator;
  if (!lookup(sqs)) push(sqs, 'review:sqs');
  for (const name of names) {
    const entry = plan[name];
    const key = tag(number, name, entry);
    if (!entry.digest && !lookup(key)) push(key, image(name));
  }
  if (!validDigest(lookup(sqs))) throw Error('Missing emulator');
  for (const name of names) {
    const entry = plan[name];
    const digest = lookup(tag(number, name, entry));
    if (!validDigest(digest) || (entry.digest && entry.digest !== digest))
      throw Error('Missing or changed ' + name + ' image. Retry from planning.');
    release[name] = { ...entry, digest };
  }
  serialize({ release });
  return { release };
}

export function describe(key, run = spawnSync) {
  const result = run(
    'aws',
    [
      'ecr',
      'describe-images',
      '--repository-name',
      'careflow-sandbox',
      '--image-ids',
      'imageTag=' + key,
      '--query',
      'imageDetails[0].imageDigest',
      '--output',
      'text',
    ],
    { encoding: 'utf8' },
  );
  if (result.error) throw result.error;
  if (result.status !== 0 && result.stderr.includes('(ImageNotFoundException)')) return;
  if (result.status !== 0 || !validDigest(result.stdout.trim()))
    throw Error('Could not verify registry tag ' + key);
  return result.stdout.trim();
}

function uploader(repository) {
  let loggedIn = false;
  return (key, image) => {
    if (image === 'review:sqs')
      execFileSync('docker', ['build', '-t', image, 'infra/local/emulator'], {
        stdio: 'inherit',
      });
    if (!loggedIn) {
      const input = execFileSync('aws', ['ecr', 'get-login-password']);
      execFileSync(
        'docker',
        ['login', '--username', 'AWS', '--password-stdin', repository.split('/')[0]],
        { input },
      );
      loggedIn = true;
    }
    const ref = repository + ':' + key;
    execFileSync('docker', ['tag', image, ref]);
    execFileSync('docker', ['push', ref], { stdio: 'inherit' });
  };
}

export function commit(record, number, head, store, latest) {
  if (record.release.number !== number || record.release.head !== head)
    throw Error('Unexpected preview release');
  return publish(store, record, latest);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {
    NUMBER,
    REVISION: head,
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
  } = process.env;
  const targets = process.env.SPLIT_PORTALS === 'true' ? splitComponents : components;
  const names = Object.keys(targets);
  const number = Number(NUMBER);
  if (!/^[1-9][0-9]{0,8}$/.test(NUMBER) || !/^[a-f0-9]{40}$/.test(head))
    throw Error('Invalid preview identity');
  const emit = (key, value) => appendFileSync(output, key + '=' + value + '\n');
  switch (process.argv[2]) {
    case 'fingerprints': {
      const inputs = snapshot(
        head,
        undefined,
        undefined,
        readFileSync(publisher, 'utf8'),
        targets,
      );
      for (const name of names)
        if (!inputs[name].fingerprint)
          console.warn('Unknown inputs for ' + name + '. Forcing a fresh build.');
      emit('hashes', JSON.stringify(fingerprints(inputs)));
      break;
    }
    case 'plan': {
      const choice = plan(
        branch(process.env.GH_TOKEN).read(),
        number,
        head,
        JSON.parse(process.env.HASHES),
        describe,
      );
      emit('plan', JSON.stringify(choice));
      emit('build', selection(choice));
      for (const name of names)
        appendFileSync(
          summary,
          '- ' +
            name +
            ': ' +
            (choice[name].digest ? 'reuse ' + choice[name].digest : 'build') +
            '\n',
        );
      break;
    }
    case 'publish': {
      const choice = JSON.parse(process.env.PLAN);
      if (choice.number !== number || choice.head !== head)
        throw Error('Unexpected preview plan');
      const emulator = createHash('sha256')
        .update(readFileSync('infra/local/emulator/Dockerfile'))
        .digest('hex');
      const record = deliver(choice, emulator, describe, uploader(process.env.REPOSITORY));
      emit('record', JSON.stringify(record));
      break;
    }
    case 'commit':
      emit('result', commit(JSON.parse(process.env.RECORD), number, head, branch(), current));
      break;
    default:
      throw Error('Unknown selective publication command');
  }
}
