import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { portals } from '../ci/components.mjs';
export function lookup(repository, region, revision, run = spawnSync, web = false) {
  const prefix = web === true ? 'web-' : web === false ? '' : web;
  if (
    !['', 'web-', ...portals.map((k) => k + '-')].includes(prefix) ||
    region !== 'ap-southeast-2' ||
    !/^\d{12}\.dkr\.ecr\.ap-southeast-2\.amazonaws\.com\/careflow-sandbox$/.test(repository) ||
    !/^[a-f0-9]{40}$/.test(revision)
  )
    throw new Error('Invalid sandbox or revision');
  const result = run(
    'aws',
    [
      'ecr',
      'describe-images',
      '--registry-id',
      repository.split('.')[0],
      '--repository-name',
      'careflow-sandbox',
      '--image-ids',
      'imageTag=' + prefix + revision,
      '--query',
      'imageDetails[0].imageDigest',
      '--output',
      'text',
      '--region',
      region,
    ],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    if (result.stderr?.includes('(ImageNotFoundException)')) return null;
    throw new Error('ECR lookup failed. Verify identity and repository access.');
  }
  const digest = result.stdout.trim();
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) throw new Error('Invalid image digest');
  return digest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { REPOSITORY, AWS_REGION, GITHUB_SHA, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } =
    process.env;
  const web = process.env.IMAGE_PREFIX ?? '';
  const digest = lookup(REPOSITORY, AWS_REGION, GITHUB_SHA, spawnSync, web);
  if (!digest && process.argv[2] === 'require') throw new Error('Missing published digest');
  appendFileSync(GITHUB_OUTPUT, 'exists=' + Boolean(digest) + '\n');
  if (digest) appendFileSync(GITHUB_OUTPUT, 'digest=' + digest + '\n');
  if (digest)
    appendFileSync(GITHUB_STEP_SUMMARY, 'Commit ' + GITHUB_SHA + ', digest ' + digest + '\n');
}
