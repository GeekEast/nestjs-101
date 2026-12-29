import { pathToFileURL } from 'node:url';
import { publication, run, sandboxContext, selectedContext } from './developer.mjs';
import { namesFor } from '../ci/components.mjs';
import { file, marker, serialize } from './preview-record.mjs';

const repo = 'GeekEast/nestjs-101';
const revision = /^[0-9a-f]{40}$/;
const registry = /^\d{12}\.dkr\.ecr\.ap-southeast-2\.amazonaws\.com\/careflow-sandbox$/;

// Pin both paths to one Git tree. A concurrent write for another PR is harmless.
async function readRelease(gh, number, sha) {
  const tip = (await gh('git/ref/heads/preview-state')).object.sha;
  if (!revision.test(tip)) throw Error('Invalid preview state revision');
  const read = async (path) => {
    const blob = await gh('contents/' + path + '?ref=' + tip);
    if (blob.type !== 'file' || blob.path !== path || blob.encoding !== 'base64')
      throw Error('Invalid release file');
    return Buffer.from(blob.content, 'base64').toString('utf8');
  };
  const raw = await read(file(number));
  const record = JSON.parse(raw);
  const { release } = record;
  if (
    serialize(record) !== raw ||
    release.number !== Number(number) ||
    release.head !== sha ||
    (await read(marker(release))) !== ''
  )
    throw Error('Unexpected preview release');
  return release;
}

const headKey = 'careflow.dev/release-head';
const recorded = (app) =>
  Object.hasOwn(app.metadata?.annotations ?? {}, headKey) ||
  app.spec.sources.some((source) => Object.hasOwn(source.helm?.valuesObject ?? {}, 'record'));

function verifyImage(pod, role, image, digest, init = false) {
  const actual = (init ? pod.status.initContainerStatuses : pod.status.containerStatuses)?.find(
    (c) => c.name === role,
  );
  const ready = init ? actual?.state?.terminated?.exitCode === 0 : actual?.ready;
  if (!ready || !actual.imageID) throw Error('Waiting for ' + role);
  if (!digest) {
    if (actual.image !== image) throw Error('Waiting for head tag on ' + role);
    return;
  }
  const spec = (init ? pod.spec.initContainers : pod.spec.containers)?.find(
    (c) => c.name === role,
  );
  // A configured digest alone cannot prove which image the runtime started.
  const id = actual.imageID.replace(/^docker-pullable:\/\//, '');
  if (spec?.image !== image || (id !== image && id !== digest))
    throw Error('Unverified runtime digest for ' + role);
}

export async function checkPreview(number, sha, call, context) {
  if (!/^[1-9][0-9]{0,8}$/.test(number) || !revision.test(sha)) throw Error('Invalid target');
  const gh = async (path, ...args) =>
    JSON.parse(await call('gh', ['api', 'repos/' + repo + '/' + path, ...args]));
  const pr = await gh('pulls/' + number);
  if (String(pr.number) !== number || pr.head.sha !== sha || pr.base.repo.full_name !== repo)
    throw Error('Head changed');

  const comments = await gh(
    'issues/' + number + '/comments?per_page=100',
    '--paginate',
    '--slurp',
  );
  const published = publication(pr, comments.flat());
  if (!published) throw Error('No current trusted publication');

  const ctx = await sandboxContext(call, context);
  const get = async (namespace, ...args) =>
    JSON.parse(
      await call('kubectl', [
        '--context',
        ctx,
        '--request-timeout=8s',
        '-n',
        namespace,
        'get',
        ...args,
        '-o',
        'json',
      ]),
    );
  const name = 'careflow-pr-' + number;
  const app = await get('argocd', 'applications.argoproj.io/' + name);
  const release = recorded(app) ? await readRelease(gh, number, sha) : undefined;

  // Argo tracks the charts on main. Inspect all actual backends of the preview gateway.
  const { items } = await get(
    'careflow-previews',
    'pods',
    '-l',
    'app in (' +
      namesFor(release)
        .map((k) => (k === 'api' ? name : name + '-' + k))
        .join(',') +
      ')',
  );
  verifyRollout(number, sha, app, items, release);
  if (release && JSON.stringify(await readRelease(gh, number, sha)) !== JSON.stringify(release))
    throw Error('Release changed during verification');
  const latest = await gh('pulls/' + number);
  if (latest.head.sha !== sha || publication(latest, comments.flat()) !== published)
    throw Error('Preview changed during verification');
  return latest.body ?? '';
}

export function verifyRollout(number, sha, app, items, release) {
  if (
    app.metadata?.deletionTimestamp ||
    app.status?.sync?.status !== 'Synced' ||
    app.status?.health?.status !== 'Healthy'
  )
    throw Error('Waiting for Argo CD');
  const name = 'careflow-pr-' + number;
  const repository = app.spec.sources[0].helm.valuesObject.repository;
  const names = namesFor(release);
  if (!registry.test(repository) || items.length !== names.length)
    throw Error('Unexpected rollout');
  if (recorded(app) || release) {
    if (
      !release ||
      release.head !== sha ||
      release.number !== Number(number) ||
      app.metadata?.annotations?.[headKey] !== sha ||
      app.spec.sources.length !== names.length
    )
      throw Error('Unexpected Argo CD release');
    for (const component of names) {
      const values = app.spec.sources.find((s) =>
        component === 'api'
          ? s.path === 'infra/preview'
          : s.path === 'infra/web' && (s.helm?.valuesObject?.portal ?? 'web') === component,
      )?.helm?.valuesObject;
      if (
        values?.repository !== repository ||
        values.revision !== sha ||
        values.number !== number ||
        values.record?.number !== number ||
        values.record.digest !== release[component].digest
      )
        throw Error('Unexpected Argo CD source for ' + component);
    }
  }
  for (const component of names) {
    const suffix = component === 'api' ? '' : '-' + component;
    const roles = suffix ? ['web'] : ['api', 'relay', 'worker'];
    const pod = items.find((p) => p.metadata.labels.app === name + suffix);
    if (
      !pod ||
      pod.metadata.deletionTimestamp ||
      !pod.status?.conditions?.some((c) => c.type === 'Ready' && c.status === 'True')
    )
      throw Error('Waiting for ready pods');
    const digest = release?.[component].digest;
    const image = digest
      ? repository + '@' + digest
      : repository + ':preview' + suffix + '-' + number + '-' + sha;
    for (const role of roles) verifyImage(pod, role, image, digest);
    if (digest && !suffix)
      for (const role of ['initialize', 'migrate']) verifyImage(pod, role, image, digest, true);
  }
}

const start = '<!-- careflow-demo:start -->';
const end = '<!-- careflow-demo:end -->';

function managedContent(previous) {
  const [record, ...links] = previous.trim().split(/\r?\n(?:\r?\n)*/);
  const attachment = /^https:\/\/github\.com\/user-attachments\/assets\/[\w-]+$/;
  const image = /^!\[(?:Before|After|Preview result)?\]\(([^)]+)\)$/;
  return (
    /^Recorded commit `[0-9a-f]{40}`$/.test(record) &&
    links.length >= 1 &&
    links.length <= 2 &&
    links.every((line) => {
      if (attachment.test(line)) return true;
      const path = image.exec(line)?.[1];
      return (
        attachment.test(path) ||
        /^\.\/(demo\.(?:webm|mp4)|(?:demo|before|after)\.png)$/.test(path)
      );
    })
  );
}

// Only generate a draft. GitHub attachment upload and the final edit require separate review.
export function demoBody(body, sha, format) {
  const media = {
    video: '![](./demo.webm)',
    mp4: '![](./demo.mp4)',
    still: '![Preview result](./demo.png)',
    pair: '![Before](./before.png)\n\n![After](./after.png)',
  };
  if (!revision.test(sha) || !Object.hasOwn(media, format)) throw Error('Invalid demo');
  const nl = body.includes('\r\n') ? '\r\n' : '\n';
  const block = [start, 'Recorded commit `' + sha + '`', media[format], end]
    .join('\n\n')
    .replaceAll('\n', nl);
  const headings = [...body.matchAll(/^ {0,3}##[ \t]+demo[ \t#]*$/gim)];
  if (!headings.length && !body.includes('<!-- careflow-demo:'))
    return body + (body ? nl + nl : '') + '## Demo' + nl + nl + block;

  const from = body.indexOf(start);
  const to = body.indexOf(end);
  if (
    headings.length !== 1 ||
    from < headings[0].index ||
    to < from ||
    body.split('<!-- careflow-demo:').length !== 3 ||
    /^ {0,3}#{1,6}[ \t]/m.test(body.slice(headings[0].index + headings[0][0].length, from)) ||
    !managedContent(body.slice(from + start.length, to))
  )
    throw Error('Ambiguous Demo section');
  return body.slice(0, from) + block + body.slice(to + end.length);
}

async function main([number, sha, format, ...extra]) {
  if (extra.length) throw Error('Unexpected arguments');
  const body = await checkPreview(number, sha, run, selectedContext());
  if (format) process.stdout.write(demoBody(body, sha, format));
  else console.log('Preview workloads ready for PR #' + number + ' at ' + sha);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv.slice(2)).catch(() => {
    console.error(
      'Demo unavailable. Check the PR head, preview publication, sandbox rollout and Demo markers.',
    );
    process.exitCode = 1;
  });
