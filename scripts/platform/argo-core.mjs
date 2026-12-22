import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

// The lab and Dev use the same verified controller installation. Render only.
const yaml = execFileSync(
  process.platform === 'win32' ? 'curl.exe' : 'curl',
  [
    '-fsSL',
    '--retry',
    '3',
    'https://raw.githubusercontent.com/argoproj/argo-cd/v3.6.7/manifests/core-install.yaml',
  ],
  { encoding: 'utf8', maxBuffer: 12 * 1024 * 1024 },
);
assert.equal(
  createHash('sha256').update(yaml).digest('hex'),
  '4ef58c3726ada9932de025ac6891cf473e2aefacfbf4d70b63a44f287947094f',
);

process.stdout.write(
  yaml
    .replaceAll(
      'image: quay.io/argoproj/argocd:v3.6.7',
      'image: quay.io/argoproj/argocd:v3.6.7@sha256:a7a33ec4006a976e962585ba7333777e5c065ba92e7860b4d5f8a91f6e826910',
    )
    .replaceAll(
      'image: public.ecr.aws/docker/library/redis:8.10.1-alpine',
      'image: public.ecr.aws/docker/library/redis:8.10.1-alpine@sha256:ef216d85ec44f4fdf7c0e6df2d1757a4734ed32fbb278cabd3181b5a27353b79',
    ),
);
