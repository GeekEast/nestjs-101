import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const image =
  'ghcr.io/ggml-org/llama.cpp:server@sha256:ab99642c0973d2fd4ba23b8ebfd3431b68f3008fcb2ba0273ef26958828b7131';
const url =
  'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf';
const digest = '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597';

async function verify(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== digest)
    throw new Error('Model checksum mismatch. Clear the model cache.');
}

async function weights() {
  const dir = resolve(
    process.env.CAREFLOW_MODEL_DIR || join(homedir(), '.cache', 'careflow-context'),
  );
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'model.gguf');
  if (existsSync(file)) {
    await verify(file);
    return file;
  }
  const part = file + '.' + randomUUID();
  try {
    execFileSync('curl', ['-fsSL', '--retry', '2', '--max-time', '420', '--output', part, url]);
    await verify(part);
    renameSync(part, file);
    return file;
  } finally {
    rmSync(part, { force: true });
  }
}

// No repository mount, network access, API credential or host port. The only
// request enters over stdin to curl in the container's own loopback namespace.
export async function infer(request) {
  const model = await weights();
  const name = 'careflow-review-' + randomUUID();
  const docker = (args, input) =>
    execFileSync('docker', args, {
      encoding: 'utf8',
      input,
      timeout: 780000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  try {
    docker([
      'run',
      '--rm',
      '-d',
      '--name',
      name,
      '--network',
      'none',
      '--read-only',
      '--tmpfs',
      '/tmp',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--mount',
      'type=bind,source=' + model + ',target=/model.gguf,readonly',
      image,
      '-m',
      '/model.gguf',
      '--offline',
      '--no-webui',
      '--no-warmup',
      '--parallel',
      '1',
      '--threads',
      '4',
      '--ctx-size',
      '16384',
    ]);
    const curl = ['exec', '-i', name, 'curl', '-fsS'];
    docker([
      ...curl,
      '--retry',
      '60',
      '--retry-delay',
      '1',
      '--retry-connrefused',
      '--max-time',
      '5',
      'http://127.0.0.1:8080/health',
    ]);
    const response = docker(
      [
        ...curl,
        '--max-time',
        '720',
        '-H',
        'Content-Type: application/json',
        '--data-binary',
        '@-',
        'http://127.0.0.1:8080/v1/chat/completions',
      ],
      JSON.stringify(request),
    );
    const choice = JSON.parse(response).choices[0];
    if (choice.finish_reason !== 'stop') throw new Error('Incomplete model response');
    return JSON.parse(choice.message.content);
  } finally {
    execFileSync('docker', ['rm', '-f', name], { stdio: 'ignore', timeout: 30000 });
  }
}
