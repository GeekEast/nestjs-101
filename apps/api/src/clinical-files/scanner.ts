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
export async function scanWithCurrentDefinitions(bytes: Buffer): Promise<Verdict> {
  if (!currentDefinitions(await command(13310))) throw new Error('Refresh scanner definitions');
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

// An explicit system principal distinguishes background decisions from user actions.
const system = '00000000-0000-0000-0000-000000000000';
export async function processFiles(db: DataSource, scan: Scanner = scanFile) {
  await db.query(
    `WITH due AS (
 SELECT id FROM clinical_files WHERE content IS NOT NULL AND expires<=now()
 ORDER BY expires LIMIT 50 FOR UPDATE SKIP LOCKED
 ), removed AS (
 UPDATE clinical_files SET state='expired',content=NULL,revision=revision+1 FROM due
 WHERE clinical_files.id=due.id RETURNING clinic,clinical_files.id
 ) INSERT INTO audit(clinic,actor_id,action,target) SELECT clinic,$1,'file.expired',id FROM removed`,
    [system],
  );
  // Never hold a row lock or a connection during network I/O. The attempt fences late verdicts.
  const [job] = await db.query<
    { id: string; content: Buffer; attempts: number; format: string }[]
  >(`WITH next AS (
 SELECT id FROM clinical_files WHERE state='quarantined' AND retry_at<=now() AND expires>now()
 ORDER BY retry_at LIMIT 1 FOR UPDATE SKIP LOCKED
 ), claimed AS (
 UPDATE clinical_files SET attempts=attempts+1,retry_at=clock_timestamp()+interval '30 seconds'
 FROM next WHERE clinical_files.id=next.id RETURNING clinical_files.id,content,attempts,format
 ) SELECT * FROM claimed`);
  if (!job) return;
  let verdict: Verdict | 'offline' | 'invalid';
  try {
    verdict = await scan(job.content);
    if (verdict === 'clean' && !(await inspect(job.content, job.format))) verdict = 'invalid';
  } catch {
    verdict = 'offline';
  }
  const retry = verdict === 'offline' && job.attempts < 3;
  const clean = verdict === 'clean';
  await db.query(
    `WITH decided AS (
 UPDATE clinical_files SET state=CASE WHEN $3 THEN 'review' WHEN $4 THEN 'quarantined' ELSE 'rejected' END,
 revision=revision+CASE WHEN $4 THEN 0 ELSE 1 END,
 expires=CASE WHEN $3 THEN clock_timestamp()+interval '24 hours' ELSE expires END,
 content=CASE WHEN $3 OR $4 THEN content ELSE NULL END
 WHERE id=$1 AND attempts=$2 AND state='quarantined' AND expires>clock_timestamp()
 RETURNING clinic,id
 ) INSERT INTO audit(clinic,actor_id,action,target,reason) SELECT clinic,$5,$6,id,$7 FROM decided`,
    [
      job.id,
      job.attempts,
      clean,
      retry,
      system,
      clean ? 'file.clean' : retry ? 'file.retry' : 'file.rejected',
      clean ? null : verdict,
    ],
  );
}
