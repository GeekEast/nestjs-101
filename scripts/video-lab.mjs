import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

// Never reuse a developer's Cloud credentials or attach to an existing server.
const key = randomBytes(12).toString('hex');
const secret = randomBytes(32).toString('hex');
const env = {
  VIDEO_PROVIDER: 'livekit',
  LIVEKIT_API_KEY: key,
  LIVEKIT_API_SECRET: secret,
  LIVEKIT_API_URL: 'http://127.0.0.1:7880',
  LIVEKIT_WS_URL: 'ws://127.0.0.1:7880',
};
const container = execFileSync(
  'docker',
  [
    'compose',
    '--profile',
    'video',
    'run',
    '--rm',
    '--service-ports',
    '--no-deps',
    '-d',
    'livekit',
  ],
  {
    encoding: 'utf8',
    env: { ...process.env, CAREFLOW_LOCAL_KEYS: key + ': ' + secret },
    stdio: ['ignore', 'pipe', 'inherit'],
  },
).trim();
if (!/^[a-f0-9]{64}$/.test(container)) throw Error('Unexpected LiveKit container identifier');
try {
  for (let i = 0; i < 40; i++) {
    const response = await globalThis
      .fetch(env.LIVEKIT_API_URL, {
        signal: globalThis.AbortSignal.timeout(1000),
      })
      .catch(() => null);
    if (response?.ok) break;
    if (i === 39) throw Error('Local LiveKit unavailable');
    await delay(250);
  }
  if (process.argv[2] === 'test') {
    const { exercise } = await import('../apps/web/test/video-lab.mjs');
    const { SCRIBE_MODEL_DIR, PATIENT_WAV, CLINICIAN_WAV } = process.env;
    if (SCRIBE_MODEL_DIR && (!PATIENT_WAV || !CLINICIAN_WAV))
      throw Error('Provide two synthetic WAVs');
    const inputs = { ...env, SCRIBE_MODEL_DIR, PATIENT_WAV, CLINICIAN_WAV };
    await exercise(inputs);
    if (SCRIBE_MODEL_DIR) await exercise(inputs, true);
  } else {
    const child = spawn(
      process.execPath,
      ['apps/api/dist/src/main.js', 'care', '--sample-schedule'],
      { env: { ...process.env, ...env }, stdio: 'inherit' },
    );
    const stop = () => child.kill();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    process.exitCode = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', (code) => resolve(code ?? 0));
    });
  }
} finally {
  execFileSync('docker', ['stop', container], { stdio: 'ignore' });
}
