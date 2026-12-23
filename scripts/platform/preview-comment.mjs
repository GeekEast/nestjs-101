import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const marker = '<!-- careflow-private-preview -->';
const repository = 'GeekEast/nestjs-101';

function github(path, method = 'GET', body) {
  const options =
    method === 'GET' && path.includes('/comments?') ? ['--paginate', '--slurp'] : [];
  if (body) options.push('--input', '-');
  const response = execFileSync(
    'gh',
    ['api', '--method', method, ...options, 'repos/' + repository + '/' + path],
    {
      input: body ? JSON.stringify({ body }) : undefined,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  return JSON.parse(response);
}

export function updatePreviewComment({ number, revision, zone, mode }, api = github) {
  if (!/^[1-9][0-9]{0,8}$/.test(number) || !/^[a-f0-9]{40}$/.test(revision))
    throw Error('Invalid PR number or head');
  if (!['published', 'updating', 'retired'].includes(mode))
    throw Error('Unknown preview event');
  const endpoint = 'issues/' + number + '/comments';
  const existing = api(endpoint + '?per_page=100')
    .flat()
    .find(
      (c) =>
        c.user.login === 'github-actions[bot]' &&
        c.user.type === 'Bot' &&
        c.body?.startsWith(marker + '\n'),
    );
  if (!existing && mode !== 'published') return;

  // A newer push, label change or close can race a queued notification.
  const pr = api('pulls/' + number);
  if (
    String(pr.number) !== String(number) ||
    pr.user.login !== 'GeekEast' ||
    pr.head.repo?.full_name !== repository ||
    pr.base.repo.full_name !== repository ||
    pr.base.ref !== 'main' ||
    pr.head.sha !== revision
  )
    return;
  const optedIn = pr.state === 'open' && pr.labels.some((l) => l.name === 'preview');
  const enabled = pr.labels.some((l) => l.name === 'preview-ready');
  if (mode === 'retired' ? optedIn : !optedIn || enabled !== (mode === 'published')) return;

  const lines = [marker, '### CareFlow private preview', ''];
  if (mode === 'published') {
    if (
      typeof zone !== 'string' ||
      zone.length > 235 ||
      !/^preview(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?){2,}$/.test(zone)
    )
      throw Error('Set PREVIEW_ZONE to the delegated preview hostname');
    const url = 'https://pr-' + number + '.' + zone + '/docs';
    lines.push(
      '[Patient](https://pr-' +
        number +
        '.' +
        zone +
        '/patient) · [Clinician](https://pr-' +
        number +
        '.' +
        zone +
        '/clinician)',
      '',
      '[Open Web](https://pr-' +
        number +
        '.' +
        zone +
        '/) · [Open Swagger UI](' +
        url +
        ') · Tailscale required',
      '',
      'Image published for `' +
        revision.slice(0, 12) +
        '`. Allow several minutes for Argo CD and startup. If you see a 502, retry shortly.',
      '',
      'Use synthetic data only. A new pod starts with an empty database and fresh sample slots.',
    );
  } else if (mode === 'updating') {
    lines.push(
      'Checking `' +
        revision.slice(0, 12) +
        '`. The link will return after successful publication.',
    );
  } else {
    lines.push('Preview disabled. Argo CD will remove the temporary resources.');
  }

  const body = lines.join('\n');
  if (existing?.body === body) return;
  if (existing) api('issues/comments/' + existing.id, 'PATCH', body);
  else api(endpoint, 'POST', body);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { NUMBER: number, REVISION: revision, PREVIEW_ZONE: zone } = process.env;
  updatePreviewComment({ number, revision, zone, mode: process.argv[2] });
}
