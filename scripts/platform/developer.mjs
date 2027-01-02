import { execFile } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { parseEnv, promisify, parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { portals } from '../ci/components.mjs';
import { directory } from './directory.mjs';
import { inspectPortal } from './release-runtime.mjs';

export function kubectlEnvironment() {
  const file = '.local/discovery.env';
  if (process.env.CI || !existsSync(file)) return process.env;
  const values = parseEnv(readFileSync(file, 'utf8'));
  const env = { ...process.env };
  for (const key of ['AWS_PROFILE', 'KUBECONFIG', 'CAREFLOW_KUBE_CONTEXT']) {
    if (values[key]) env[key] ??= values[key];
  }
  return env;
}

export const run = async (tool, args) =>
  (
    await promisify(execFile)(tool, args, {
      windowsHide: true,
      env: tool === 'kubectl' ? kubectlEnvironment() : process.env,
      timeout: 12000,
      maxBuffer: 4 * 1024 * 1024,
    })
  ).stdout.trim();
const json = async (call, tool, ...args) => JSON.parse(await call(tool, args));
export async function sandboxContext(call, context) {
  const ctx = context || (await call('kubectl', ['config', 'current-context']));
  if (!/^arn:aws:eks:ap-southeast-2:\d{12}:cluster\/careflow-sandbox$/.test(ctx))
    throw Error('Invalid sandbox context');
  return ctx;
}
export const selectedContext = () => kubectlEnvironment().CAREFLOW_KUBE_CONTEXT;
const repo = 'GeekEast/nestjs-101';
const add = (report, env, origin, [name, path, probe], source) => {
  report.links.push({
    env,
    name,
    url: origin + path,
    source,
    ...(probe ? { probe: origin + probe } : {}),
  });
};
const local = (port) => 'http://127.0.0.1:' + port;
async function localLinks(config, report, call) {
  add(report, 'local', local(config.webPort), config.web, 'configured');
  for (const link of config.api)
    add(report, 'local', local(config.apiPort), link, 'configured');
  const rows = await call('docker', [
    'ps',
    '--filter',
    'label=com.docker.compose.project',
    '--format',
    '{{.Label "com.docker.compose.project"}} {{.Label "com.docker.compose.service"}} {{.Ports}}',
  ]);
  for (const line of rows.split(/\r?\n/)) {
    const match = line.match(/^(careflow-[0-9a-f]{8}) (\w+) (.+)$/);
    if (!match) continue;
    const spec = config.observe.find((item) => item.service === match[2]);
    if (!spec) continue;
    for (const [, port, target] of match[3].matchAll(
      /(?:^|, )127\.0\.0\.1:(\d+)->(\d+)\/tcp/g,
    )) {
      if (target === spec.port && Number(port) > 0 && Number(port) <= 65535)
        add(report, 'local', local(port), spec.link, match[1]);
    }
  }
}

const kube = (call, ctx, kind, namespace = 'careflow') =>
  json(
    call,
    'kubectl',
    '--context',
    ctx,
    '--request-timeout=8s',
    '-n',
    namespace,
    'get',
    kind,
    '-o',
    'json',
  );
async function devLinks(config, report, call, context) {
  let peers = [];
  try {
    const state = await json(call, 'tailscale', 'status', '--json');
    report.tailscale = state.BackendState === 'Running';
    if (report.tailscale)
      peers = Object.values(state.Peer ?? {})
        .map((p) => p.DNSName?.replace(/\.$/, ''))
        .filter(Boolean);
  } catch {
    report.warnings.push('Tailscale status unavailable. Check the local client.');
  }
  const ingresses = new Map();
  try {
    const ctx = await sandboxContext(call, context);
    // Reuse the verified context for the workload check without printing the ARN.
    Object.defineProperty(report, 'context', { value: ctx });
    await Promise.all(
      [...new Set(config.routes.map((r) => r.namespace))].map(async (ns) => {
        try {
          const { items } = await kube(call, ctx, 'ingress', ns);
          if (!Array.isArray(items)) throw Error();
          ingresses.set(ns, items);
        } catch {
          report.warnings.push('Dev Ingress unavailable in ' + ns + '. Check sandbox access.');
        }
      }),
    );
  } catch {
    report.warnings.push('Dev Ingress unavailable. Check the sandbox kubeconfig and sign-in.');
  }
  for (const route of config.routes) {
    const item = ingresses
      .get(route.namespace)
      ?.find(
        (i) => i.metadata?.name === route.name && i.spec?.ingressClassName === 'tailscale',
      );
    const matches = (name) =>
      typeof name === 'string' &&
      name.startsWith(route.host + '.') &&
      /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(name);
    const assigned = item?.status?.loadBalancer?.ingress?.map((i) => i.hostname).find(matches);
    const host = assigned ?? peers.find(matches);
    if (!host) {
      // The workflow platform is bootstrapped separately. Keep plain Dev discovery usable.
      if (!item && ['careflow-temporal-ui', 'careflow-mailpit'].includes(route.service))
        continue;
      report.warnings.push('No private address for ' + route.host);
      report.missing.push(route.host);
      continue;
    }
    for (const link of route.links)
      add(report, 'dev', 'https://' + host, link, assigned ? 'ingress' : 'tailscale');
  }
}

// Only accept a publication for the live PR head. Never probe URLs from comments.
export function publication(pr, comments) {
  if (
    !Number.isSafeInteger(pr.number) ||
    pr.number < 1 ||
    pr.state !== 'open' ||
    pr.user?.login !== 'GeekEast' ||
    pr.head?.repo?.full_name !== repo ||
    pr.base?.ref !== 'main' ||
    !['preview', 'preview-ready'].every((name) => pr.labels?.some((l) => l.name === name))
  )
    return;
  const body = comments.find(
    (c) =>
      c.user?.login === 'github-actions[bot]' &&
      c.user.type === 'Bot' &&
      c.body?.startsWith('<!-- careflow-private-preview -->\n'),
  )?.body;
  if (
    !body ||
    !/^[a-f0-9]{40}$/.test(pr.head.sha) ||
    !body.includes('Image published for `' + pr.head.sha.slice(0, 12) + '`.')
  )
    return;
  const url = body.match(
    /\[Open Web\]\((https:\/\/pr-\d+\.preview(?:\.[a-z0-9-]+){2,})\/\)/,
  )?.[1];
  if (
    url?.startsWith('https://pr-' + pr.number + '.') &&
    body.includes('[Open Swagger UI](' + url + '/docs)')
  )
    return url;
}

async function previews(config, report, call) {
  const gh = (path, ...args) => json(call, 'gh', 'api', 'repos/' + repo + '/' + path, ...args);
  const pages = await gh(
    'issues?state=open&labels=preview-ready&per_page=100',
    '--paginate',
    '--slurp',
  );
  for (const issue of pages.flat().filter((i) => i.pull_request)) {
    try {
      const number = issue.number;
      const pr = await gh('pulls/' + number);
      const comments = await gh(
        'issues/' + number + '/comments?per_page=100',
        '--paginate',
        '--slurp',
      );
      const url = publication(pr, comments.flat());
      if (url) {
        for (const portal of portals) {
          const label = portal[0].toUpperCase() + portal.slice(1);
          add(report, 'preview', url, [label, '/' + portal], 'PR #' + number);
        }
        for (const link of [config.web, config.api[0]])
          add(report, 'preview', url, link, 'PR #' + number);
      } else report.warnings.push('PR #' + number + ' has no matching publication yet.');
    } catch {
      report.warnings.push('Preview publication unavailable. Check the PR.');
    }
  }
}

export async function discover(config, env, call = run, context) {
  const report = { links: [], warnings: [], missing: [] };
  for (const [scope, load] of Object.entries({
    local: localLinks,
    dev: devLinks,
    preview: previews,
  })) {
    if (env !== 'all' && env !== scope) continue;
    try {
      await load(config, report, call, context);
    } catch {
      report.warnings.push(
        {
          local: 'Docker unavailable. Dynamic ports omitted.',
          preview: 'GitHub unavailable. Check gh auth status.',
          dev: 'Dev discovery failed.',
        }[scope],
      );
    }
  }
  return report;
}

async function probe(link, fetch) {
  const start = Date.now();
  try {
    const response = await fetch(link.probe ?? link.url, {
      signal: globalThis.AbortSignal.timeout(5000),
      redirect: 'manual',
    });
    await response.body?.cancel();
    return {
      name: link.name,
      ok: response.status === 200,
      status: response.status,
      ms: Date.now() - start,
    };
  } catch (err) {
    return {
      name: link.name,
      ok: false,
      status: err.name === 'TimeoutError' ? 'timeout' : 'unreachable',
    };
  }
}

export async function diagnose(report, env, call = run, fetch = globalThis.fetch) {
  const checks = [];
  if (env === 'dev') {
    checks.push({
      name: 'Tailscale',
      ok: report.tailscale === true,
      status:
        report.tailscale === undefined
          ? 'unknown'
          : report.tailscale
            ? 'connected'
            : 'disconnected',
    });
    for (const name of report.missing) checks.push({ name, ok: false, status: 'unresolved' });
    try {
      if (!report.context) throw Error();
      const { items } = await kube(
        call,
        report.context,
        'deployments,rollouts.argoproj.io,services,pods',
      );
      checks.push({ name: 'Kubernetes', ok: true, status: 'reachable' });
      for (const role of ['api', ...portals, 'relay', 'worker', 'grafana']) {
        const name = 'careflow-' + role;
        if (portals.includes(role)) {
          const { ok, ready, desired } = inspectPortal(role, items);
          checks.push({
            name,
            ok,
            status: ok ? ready + '/' + desired : desired ? 'check active rollout' : 'missing',
          });
          continue;
        }
        const item = items.find((d) => d.kind === 'Deployment' && d.metadata.name === name);
        const desired = item?.spec.replicas ?? 0;
        const ready = item?.status?.readyReplicas ?? 0;
        checks.push({
          name,
          ok: desired > 0 && ready === desired,
          status: item ? ready + '/' + desired : 'missing',
        });
      }
    } catch {
      checks.push({ name: 'Kubernetes', ok: false, status: 'unavailable' });
    }
  }
  const links = report.links.filter((l) => l.env === env);
  if (!links.length) checks.push({ name: env, ok: false, status: 'no endpoints' });
  return [...checks, ...(await Promise.all(links.map((link) => probe(link, fetch))))];
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { env: { type: 'string' }, json: { type: 'boolean' } },
  });
  const doctor = positionals[0] === 'doctor';
  if (doctor && positionals.length > 1 && values.env === undefined) {
    const { contributor } = await import('./contributor.mjs');
    const data = await contributor(
      positionals.slice(1),
      run,
      positionals[1] === 'preview' ? selectedContext() : undefined,
    );
    if (values.json) console.log(JSON.stringify(data));
    else {
      const { code, state, next, runbook, ...facts } = data;
      console.log(state + ' (exit ' + code + ')');
      for (const [field, value] of Object.entries(facts)) {
        console.log('  ' + field, Array.isArray(value) ? value.join(', ') || 'none' : value);
      }
      console.log(next);
      console.log(runbook);
    }
    process.exitCode = data.code;
    return;
  }
  const env = values.env ?? (doctor ? 'dev' : 'all');
  if (
    positionals.length !== 1 ||
    !['doctor', 'links'].includes(positionals[0]) ||
    !(doctor ? ['dev', 'local'] : ['local', 'dev', 'preview', 'all']).includes(env)
  )
    throw Error();
  const read = (file) => readFileSync(file, 'utf8');
  const config = directory(read);
  if (['local', 'all'].includes(env)) {
    config.apiPort = Number(
      process.env.PORT ??
        (existsSync('.env') ? parseEnv(read('.env')).PORT : undefined) ??
        config.apiPort,
    );
    config.webPort = Number(process.env.CAREFLOW_WEB_PORT ?? config.webPort);
    if (
      ![config.apiPort, config.webPort].every((p) => Number.isInteger(p) && p > 0 && p <= 65535)
    )
      throw Error();
  }
  const report = await discover(config, env, run, selectedContext());
  if (doctor) {
    report.checks = await diagnose(report, env);
    if (report.checks.some((c) => !c.ok)) process.exitCode = 1;
  }
  if (values.json) {
    console.log(JSON.stringify(report));
    return;
  }
  for (const scope of ['local', 'dev', 'preview']) {
    if (env !== 'all' && scope !== env) continue;
    const links = report.links.filter((l) => l.env === scope);
    console.log('\n' + scope.toUpperCase());
    if (!links.length) console.log('  No links discovered.');
    for (const { name, url, source } of links)
      console.log('  ' + name.padEnd(16) + url + '  (' + source + ')');
  }
  for (const warning of report.warnings) console.log('  ! ' + warning);
  if (doctor)
    for (const c of report.checks)
      console.log(
        (c.ok ? '  OK    ' : '  FAIL  ') +
          c.name.padEnd(20) +
          c.status +
          (c.ms === undefined ? '' : '  ' + c.ms + ' ms'),
      );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error(
      'Check the directory and ports. Usage: pnpm dev:links [--env local|dev|preview|all] [--json] or pnpm dev:doctor [--env dev|local | change | preview PR [SHA] | promotion COMPONENT RUN] [--json]',
    );
    process.exitCode = 2;
  });
