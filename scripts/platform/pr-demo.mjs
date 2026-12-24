import { pathToFileURL } from 'node:url';
import { publication, run, sandboxContext, selectedContext } from './developer.mjs';

const repo = 'GeekEast/nestjs-101';
const revision = /^[0-9a-f]{40}$/;
const registry = /^\d{12}\.dkr\.ecr\.ap-southeast-2\.amazonaws\.com\/careflow-sandbox$/;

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
  if (app.status?.sync?.status !== 'Synced' || app.status?.health?.status !== 'Healthy')
    throw Error('Waiting for Argo CD');

  // Argo tracks the charts on main. Inspect both actual backends of the preview gateway.
  const { items } = await get(
    'careflow-previews',
    'pods',
    '-l',
    'app in (' + name + ',' + name + '-web)',
  );
  const repository = app.spec.sources[0].helm.valuesObject.repository;
  if (!registry.test(repository) || items.length !== 2) throw Error('Unexpected rollout');
  for (const [suffix, roles] of [
    ['', ['api', 'relay', 'worker']],
    ['-web', ['web']],
  ]) {
    const pod = items.find((p) => p.metadata.labels.app === name + suffix);
    if (
      !pod ||
      pod.metadata.deletionTimestamp ||
      !pod.status?.conditions?.some((c) => c.type === 'Ready' && c.status === 'True')
    )
      throw Error('Waiting for ready pods');
    const image = repository + ':preview' + suffix + '-' + number + '-' + sha;
    for (const role of roles) {
      const current = pod.status.containerStatuses.find((c) => c.name === role);
      if (!current?.ready || !current.imageID || current.image !== image)
        throw Error('Waiting for ' + role + ' at the requested head');
    }
  }
  const latest = await gh('pulls/' + number);
  if (latest.head.sha !== sha || publication(latest, comments.flat()) !== published)
    throw Error('Preview changed during verification');
  return latest.body ?? '';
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
