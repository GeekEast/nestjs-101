import { Worker } from 'node:worker_threads';
import { createConnection } from 'node:net';
import type { DataSource } from 'typeorm';

type Verdict = 'clean' | 'blocked';
type Scanner = (bytes: Buffer) => Promise<Verdict>;

// clamd INSTREAM. Trust only an explicit, terminated response on the local socket.
function command(port: number, bytes?: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const client = createConnection({ host: '127.0.0.1', port });
    const deadline = setTimeout(fail, bytes ? 8000 : 2000);
    let reply = '';
    function close() {
      clearTimeout(deadline);
      client.destroy();
    }
    function fail() {
      close();
      reject(new Error('Scanner unavailable'));
    }
    client
      .once('error', fail)
      .once('end', fail)
      .once('connect', () => {
        if (!bytes) {
          client.write('zVERSION\0');
          return;
        }
        const size = Buffer.alloc(4);
        size.writeUInt32BE(bytes.length);
        client.write('zINSTREAM\0');
        client.write(size);
        client.write(bytes);
        client.write(Buffer.alloc(4));
      });
    client.on('data', (chunk) => {
      reply += chunk.toString('latin1');
      if (reply.length > 1024) return fail();
      if (!reply.includes('\0')) return;
      close();
      resolve(reply);
    });
  });
}

export async function scanFile(bytes: Buffer, port = 13310): Promise<Verdict> {
  const reply = await command(port, bytes);
  if (reply === 'stream: OK\0') return 'clean';
  if (/^stream: [^\0]+ FOUND\0$/.test(reply)) return 'blocked';
  throw new Error('Scanner unavailable');
}

// Check the definitions loaded in memory. A running updater alone cannot prove freshness.
export function currentDefinitions(reply: string, now = Date.now()) {
  const stamp =
    /^ClamAV [^/\0]+\/\d+\/([A-Za-z]{3} [A-Za-z]{3} [ \d]\d \d\d:\d\d:\d\d \d{4})\0$/.exec(
      reply,
    )?.[1];
  if (!stamp) return false;
  const age = now - Date.parse(stamp + ' GMT');
  return age >= 0 && age <= 7 * 86400000;
}
export async function scannerReady() {
  return currentDefinitions(await command(13310));
}
export async function scanWithCurrentDefinitions(bytes: Buffer): Promise<Verdict> {
  if (!(await scannerReady())) throw new Error('Refresh scanner definitions');
  return scanFile(bytes);
}

function inspect(bytes: Buffer, format: string): Promise<boolean> {
  return new Promise((resolve) => {
    const worker = new Worker(require.resolve('./inspect'), {
      workerData: { bytes, format },
      resourceLimits: { maxOldGenerationSizeMb: 80 },
      env: {},
      stdout: true,
      stderr: true,
    });
    const stop = (ok: boolean) => {
      clearTimeout(timer);
      void worker.terminate();
      resolve(ok);
    };
    const timer = setTimeout(() => stop(false), 4000);
    worker
      .once('message', (ok) => stop(ok === true))
      .once('error', () => stop(false))
      .once('exit', () => {
        clearTimeout(timer);
        resolve(false);
      });
  });
}

// No connection or row lock survives the round trip to clamd.
export async function processFiles(db: DataSource, scan: Scanner = scanFile) {
  const [job] = await db.query<
    { id: string; content: Buffer; attempts: number; format: string }[]
  >('SELECT * FROM public.claim_visit_file()');
  if (!job) return;
  let verdict: Verdict | 'offline' | 'invalid';
  try {
    verdict = await scan(job.content);
    if (verdict === 'clean' && !(await inspect(job.content, job.format))) verdict = 'invalid';
  } catch {
    verdict = 'offline';
  }
  await db.query('SELECT public.complete_visit_file($1,$2,$3)', [
    job.id,
    job.attempts,
    verdict,
  ]);
}
