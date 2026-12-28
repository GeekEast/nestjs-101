import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { Client } from 'pg';
import type { Speaker, Turn, statuses } from './scribe';

export type Speech = {
  transcriptOffset?: number;
  status: (typeof statuses)[number];
  turns: Turn[];
  partial: Partial<Record<Speaker, string>>;
};
type Update = { sender: string; at: number; arrival: string; state?: Speech };
const ttl = 4000;
const channel = 'careflow_speech_v1';

// NOTIFY is visible to other database roles. Only API processes may authenticate
// or read a snapshot. One SQL statement emits the ordered frames at commit.
export class SpeechLink {
  private readonly sender = randomUUID();
  private readonly key: Buffer;
  private readonly seen = new Map<string, Update>();
  private client?: Client;
  private retry?: NodeJS.Timeout;
  private disposed = false;
  private sweep?: NodeJS.Timeout;
  constructor(
    private readonly url: string,
    secret: string,
    private readonly revoke: (arrival: string) => void,
    notice = 'local-v1',
  ) {
    this.key = Buffer.from(
      hkdfSync(
        'sha256',
        secret,
        'careflow',
        notice === 'local-v1' ? channel : channel + notice,
        32,
      ),
    );
  }
  async open() {
    if (this.disposed) return;
    const client = new Client({
      connectionString: this.url,
      connectionTimeoutMillis: 3000,
      query_timeout: 2500,
      keepAlive: true,
    });
    this.client = client;
    const lost = () => {
      if (this.client !== client) return;
      this.client = undefined;
      this.seen.clear();
      clearInterval(this.sweep);
      void client.end().catch(() => {});
      if (!this.disposed) this.retry = setTimeout(() => void this.open(), 2000).unref();
    };
    client.on('error', lost).on('end', lost);
    let pending = '';
    client.on('notification', ({ payload }) => {
      if (this.client !== client || !payload) return;
      const [flag, part] = [payload[0], payload.slice(1)];
      if (flag === '+' && pending.length < 1000000) {
        pending += part;
        return;
      }
      const packet = pending + part;
      pending = '';
      if (flag !== '.') return;
      try {
        const bytes = Buffer.from(packet, 'base64');
        const cipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0, 12));
        cipher.setAuthTag(bytes.subarray(12, 28));
        const change: Update = JSON.parse(
          Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString(),
        );
        if (change.sender === this.sender || Math.abs(Date.now() - change.at) > ttl) return;
        if (change.state) this.seen.set(change.arrival, change);
        else {
          this.seen.delete(change.arrival);
          this.revoke(change.arrival);
        }
      } catch {
        /* Ignore malformed or unauthenticated notifications. */
      }
    });
    try {
      await client.connect();
      await client.query('LISTEN ' + channel);
      if (this.client !== client) return;
      this.sweep = setInterval(() => {
        for (const [arrival, value] of this.seen)
          if (Date.now() - value.at > ttl) this.seen.delete(arrival);
        pending = '';
      }, ttl).unref();
    } catch {
      lost();
    }
  }
  read(arrival: string) {
    const item = this.seen.get(arrival);
    if (item && Date.now() - item.at <= ttl) return item.state;
  }
  async send(arrival: string, state?: Speech) {
    if (!state) this.seen.delete(arrival);
    const client = this.client;
    if (!client) return;
    try {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', this.key, iv);
      const content = cipher.update(
        JSON.stringify({ sender: this.sender, at: Date.now(), arrival, state }),
      );
      const tail = cipher.final();
      const data = Buffer.concat([iv, cipher.getAuthTag(), content, tail]).toString('base64');
      const frames: string[] = [];
      for (let i = 0; i < data.length; i += 7000)
        frames.push((i + 7000 < data.length ? '+' : '.') + data.slice(i, i + 7000));
      await client.query('SELECT pg_notify($1,part) FROM unnest($2::text[]) AS part', [
        channel,
        frames,
      ]);
    } catch {
      // Never let an optional notification prevent consent withdrawal.
      if (this.client === client) void client.end().catch(() => {});
    }
  }
  async close() {
    this.disposed = true;
    clearTimeout(this.retry);
    clearInterval(this.sweep);
    this.seen.clear();
    const client = this.client;
    this.client = undefined;
    await client?.end().catch(() => {});
  }
}
