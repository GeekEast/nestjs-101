import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdtempSync,
  rmSync,
  copyFileSync,
} from 'node:fs';
import { resolve, dirname, posix } from 'node:path';
import { parseEnv } from 'node:util';
import { directory } from './directory.mjs';
import { discover } from './developer.mjs';
import { project, renderCatalog, resources } from './backstage-data.mjs';

const root = 'tools/backstage';
const local = root + '/.local';
const env = local + '/compose.env';
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);
const read = (path) => readFileSync(path, 'utf8');
const docker = (...args) => execFileSync('docker', args, { stdio: 'inherit' });
const keys = ['DB_PASSWORD', 'PORTAL_PASSWORD', 'SNAPSHOT_TOKEN'];
const compose = (...args) => {
  const values = parseEnv(read(env));
  const credentials = Object.fromEntries(keys.map((key) => [key, values[key]]));
  execFileSync(
    'docker',
    ['compose', '--env-file', env, '-f', root + '/compose.yaml', ...args],
    {
      stdio: 'inherit',
      env: { ...process.env, ...credentials },
    },
  );
};
const write = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path + '.tmp', value);
  renameSync(path + '.tmp', path);
};

function prepare() {
  mkdirSync(local + '/data', { recursive: true });
  mkdirSync(local + '/site', { recursive: true });
  if (!existsSync(env)) {
    writeFileSync(
      env,
      keys.map((k) => k + '=' + randomBytes(32).toString('hex')).join('\n') + '\n',
      { flag: 'wx', mode: 0o600 },
    );
  }
}

async function update() {
  const contract = JSON.parse(
    execFileSync(process.execPath, ['apps/api/dist/test/export-openapi.js'], {
      encoding: 'utf8',
    }),
  );
  const offline = process.env.CI === 'true' || process.env.CAREFLOW_PORTAL_OFFLINE === '1';
  // These optional host preferences never enter the portal, Compose or build processes.
  const preferences = local + '/discovery.env';
  if (!offline && existsSync(preferences)) {
    const values = parseEnv(read(preferences));
    for (const key of ['KUBECONFIG', 'CAREFLOW_KUBE_CONTEXT', 'AWS_PROFILE']) {
      if (values[key]) process.env[key] ??= values[key];
    }
  }
  const report = offline
    ? { links: [] }
    : await discover(directory(read), 'dev', undefined, process.env.CAREFLOW_KUBE_CONTEXT);
  const snapshot = { timestamp: Date.now(), resources: null };
  if (report.context) {
    try {
      const raw = execFileSync(
        'kubectl',
        [
          '--context',
          report.context,
          '--request-timeout=10s',
          '-n',
          'careflow',
          'get',
          resources,
          '-o',
          'json',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000, maxBuffer: 8 * 1024 * 1024 },
      );
      const data = project(JSON.parse(raw).items);
      if (data.deployments.length) snapshot.resources = data;
    } catch {
      console.warn(
        'Workload discovery unavailable. Check sandbox sign-in and namespace permissions.',
      );
    }
  }
  const description = renderCatalog({ files, read }, contract, report.links, snapshot);
  write(local + '/data/workloads.json', JSON.stringify(snapshot));
  write(local + '/data/catalog.yaml', description);
  console.log(
    'Cloud paths:',
    Object.keys(contract.paths).length,
    'Dev links:',
    report.links.length,
    'Dev deployments:',
    snapshot.resources?.deployments.length ?? 'unavailable',
  );
}

function docs() {
  const input = mkdtempSync(local + '/input-');
  try {
    copyFileSync(root + '/mkdocs.yml', input + '/mkdocs.yml');
    for (const path of files.filter((p) => p === 'README.md' || /^docs\/.*\.md$/.test(p))) {
      const target = path === 'README.md' ? 'docs/index.md' : path;
      const content = read(path).replace(
        /(\]\()([^)\s#:]+)(#[^)\s]*)?\)/g,
        (original, start, link, anchor = '') => {
          const full = posix.normalize(posix.join(posix.dirname(path), link));
          if (!full.startsWith('docs/') || !full.endsWith('.md'))
            return (
              start + 'https://github.com/GeekEast/nestjs-101/blob/main/' + full + anchor + ')'
            );
          return start + posix.relative(posix.dirname(target), full) + anchor + ')';
        },
      );
      write(input + '/' + target, content);
    }
    docker(
      'run',
      '--rm',
      '--network',
      'none',
      '-v',
      resolve(input) + ':/source:ro',
      '-v',
      resolve(local + '/site') + ':/site',
      'careflow-backstage-docs:local',
      '--quiet',
    );
    const site = local + '/site/default/system/careflow';
    for (const file of ['index.html', 'techdocs_metadata.json', 'search/search_index.json'])
      if (!existsSync(site + '/' + file)) throw Error('Missing TechDocs ' + file);
  } finally {
    rmSync(input, { recursive: true, force: true });
  }
}

switch (process.argv[2]) {
  case 'build':
    prepare();
    docker('build', '-q', '-t', 'careflow-backstage:local', root);
    docker(
      'build',
      '-q',
      '-f',
      root + '/Dockerfile.docs',
      '-t',
      'careflow-backstage-docs:local',
      root,
    );
    docs();
    await update();
    break;
  case 'start':
    compose('up', '-d', '--wait', '--force-recreate', 'portal');
    console.log(
      'Backstage is starting at http://127.0.0.1:7007. Run pnpm backstage:test to wait for indexing.',
    );
    break;
  case 'refresh':
    prepare();
    docs();
    await update();
    console.log('Allow a minute for the read-only catalog to ingest the new snapshot.');
    break;
  case 'stop':
    if (existsSync(env)) compose('down');
    break;
  default:
    throw Error('Expected build, start, refresh or stop');
}
