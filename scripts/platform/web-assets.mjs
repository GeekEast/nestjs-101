import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, lstatSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const checksum = (data) => createHash('sha256').update(data).digest('base64');
const cache = 'public,max-age=31536000,immutable';
export function manifest(dir) {
  const assets = join(dir, 'assets');
  if (!lstatSync(assets).isDirectory() || !lstatSync(join(dir, 'index.html')).isFile())
    throw Error('Invalid Web image');
  const files = readdirSync(assets, { withFileTypes: true }).map((entry) => {
    const { name } = entry;
    if (!entry.isFile() || !/^[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8,}\.(js|css)$/.test(name))
      throw Error('Unexpected asset. Only hashed JS and CSS may be published');
    const path = join(assets, name);
    return {
      key: 'assets/' + name,
      path,
      hash: checksum(readFileSync(path)),
      type: name.endsWith('.js') ? 'text/javascript' : 'text/css',
    };
  });
  const html = readFileSync(join(dir, 'index.html'), 'utf8');
  const links = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)];
  if (!links.length || links.some(([, key]) => !files.some((f) => f.key === key)))
    throw Error('Missing entry asset');
  return files;
}

const aws = (args) =>
  execFileSync('aws', ['--region', 'ap-southeast-2', '--no-cli-pager', ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();

export async function publish(
  files,
  { owner, bucket, host },
  run = aws,
  fetch = globalThis.fetch,
) {
  if (
    !/^[0-9]{12}$/.test(owner) ||
    !/^careflow-prod-assets-[a-z0-9-]+$/.test(bucket) ||
    !/^d[a-z0-9]+\.cloudfront\.net$/.test(host)
  )
    throw Error('Check production CDN outputs');
  if (run(['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text']) !== owner)
    throw Error('Wrong production identity');
  for (const { key, path, hash, type } of files) {
    const target = ['--bucket', bucket, '--expected-bucket-owner', owner, '--key', key];
    try {
      run([
        's3api',
        'put-object',
        ...target,
        '--if-none-match',
        '*',
        '--body',
        path,
        '--checksum-sha256',
        hash,
        '--content-type',
        type,
        '--cache-control',
        cache,
      ]);
    } catch (e) {
      if (!e.stderr?.includes('(PreconditionFailed)'))
        throw Error('Asset upload failed', { cause: e });
      const actual = run([
        's3api',
        'head-object',
        ...target,
        '--checksum-mode',
        'ENABLED',
        '--query',
        'ChecksumSHA256',
        '--output',
        'text',
      ]);
      if (actual !== hash)
        throw Error('Refusing an existing key with different bytes', { cause: e });
    }
    const res = await fetch('https://' + host + '/' + key, {
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(30000),
    });
    if (
      !res.ok ||
      res.headers.get('access-control-allow-origin') !== '*' ||
      !res.headers.get('content-type')?.startsWith(type) ||
      !res.headers.get('cache-control')?.includes('immutable') ||
      checksum(Buffer.from(await res.arrayBuffer())) !== hash
    )
      throw Error('CDN verification failed. Keep the previous release.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, image] = process.argv.slice(2);
  const offline = mode === 'check' && image === 'careflow-web:preflight';
  if (
    !offline &&
    (mode !== 'publish' ||
      !/^\d{12}\.dkr\.ecr\.ap-southeast-2\.amazonaws\.com\/careflow-[a-z0-9-]+@sha256:[a-f0-9]{64}$/.test(
        image,
      ))
  )
    throw Error('Use check careflow-web:preflight or publish with the approved digest');
  const dir = mkdtempSync(join(tmpdir(), 'web-export-'));
  let id;
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
  try {
    // Extract the exact release. Never execute the image or build in a privileged job.
    id = docker('create', '--network', 'none', image);
    docker('cp', id + ':/site/.', dir);
    const files = manifest(dir);
    if (!offline) await publish(files, JSON.parse(readFileSync(0, 'utf8')));
    console.log(files.length + ' immutable Web assets verified');
  } finally {
    if (id) docker('rm', id);
    rmSync(dir, { recursive: true, force: true });
  }
}
