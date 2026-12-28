import { Injectable, Inject, OnModuleDestroy } from '@nestjs/common';
import { fork, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { AccessToken } from 'livekit-server-sdk';
import { DataSource } from 'typeorm';
import { SETTINGS, type Settings } from '../settings';
import { SpeechLink, type Speech } from './speech-link';

export type Speaker = 'patient' | 'practitioner' | 'room';
export type Turn = {
  speaker: Speaker;
  text: string;
  voice?: string;
  reviewedRole?: 'patient' | 'practitioner';
  originalText?: string;
};
export function appendFinal(session: Speech, turn: Turn) {
  session.turns.push(turn);
  if (session.turns.length > 240) {
    session.turns.shift();
    session.transcriptOffset = (session.transcriptOffset ?? 0) + 1;
  }
}
export const statuses = ['starting', 'listening', 'unavailable'] as const;
export const roomNotices = ['room-local-v1', 'room-oak-astra-v1'] as const;
export type RoomNotice = (typeof roomNotices)[number];
export function roomNotice(settings: Settings) {
  if (!settings.scribe || !settings.video) return;
  return settings.providers ? roomNotices[1] : roomNotices[0];
}
export const openWindow = `a.status='in_progress' AND a.terms->>'mode' IN ('video','in_person')
  AND a.video_ended_at IS NULL AND (a.video_started_at IS NULL
    OR a.video_started_at > clock_timestamp() - interval '60 minutes')`;
type Active = Speech & {
  arrival: string;
  process: ChildProcess;
  timer: NodeJS.Timeout;
};

export function subscriberToken(video: NonNullable<Settings['video']>, room: string) {
  const token = new AccessToken(video.key, video.secret, { identity: 'scribe', ttl: 30 });
  token.addGrant({
    room,
    roomJoin: true,
    canSubscribe: true,
    canPublish: false,
    canPublishData: false,
    canUpdateOwnMetadata: false,
  });
  return token.toJwt();
}

// One bounded, non-resumable session per API process. Only the replica
// committing a new grant may start it. A restart never replays a grant.
@Injectable()
export class Scribe implements OnModuleDestroy {
  private readonly sessions = new Map<string, Active>();
  private readonly link?: SpeechLink;
  constructor(
    private readonly db: DataSource,
    @Inject(SETTINGS) private readonly config: Settings,
  ) {
    if (config.speechPeers)
      this.link = new SpeechLink(
        config.database,
        config.jwtSecret,
        (arrival) => {
          for (const [id, s] of this.sessions) if (s.arrival === arrival) this.stop(id);
        },
        config.providers ? 'oak-astra-v1' : 'local-v1',
      );
  }
  async onModuleInit() {
    await this.link?.open();
  }
  async onModuleDestroy() {
    for (const id of this.sessions.keys()) this.stop(id);
    await this.link?.close();
  }
  stop(id: string, arrival?: string) {
    const session = this.sessions.get(id);
    if (arrival) void this.link?.send(arrival);
    if (!session) return;
    this.sessions.delete(id);
    clearInterval(session.timer);
    session.process.kill('SIGKILL');
  }
  read(id: string, arrival: string, clinician: boolean) {
    const local = this.sessions.get(id);
    const session = local?.arrival === arrival ? local : this.link?.read(arrival);
    if (!session) return { scribeStatus: 'unavailable' as const };
    return {
      scribeStatus: session.status,
      ...(clinician
        ? {
            transcriptOffset: session.transcriptOffset,
            turns: session.turns.slice(),
            partial: Object.entries(session.partial).map(([speaker, text]) => ({
              speaker: speaker as Speaker,
              text,
            })),
          }
        : {}),
    };
  }
  async start(id: string, arrival: string) {
    const { video, scribe } = this.config;
    if (!video || !scribe || this.sessions.size) return;
    const consent = this.config.providers ? 'scribe_provider_v1' : 'scribe_local_v1';
    try {
      await this.db.transaction(async (tx) => {
        const [row] = await tx.query(
          `SELECT a.video_id, a.terms->>'mode' AS mode FROM appointments a WHERE a.id=$1 AND a.arrival_id=$2 AND a.${consent}='granted' AND a.video_started_at IS NOT NULL AND ${openWindow} FOR UPDATE`,
          [id, arrival],
        );
        if (!row?.video_id) return;
        const token = await subscriberToken(video, row.video_id);
        if (this.sessions.size) return;
        const child = fork(join(__dirname, 'transcribe.js'), [], {
          env: {
            SystemRoot: process.env.SystemRoot,
            PATH: process.env.PATH,
            OMP_NUM_THREADS: '1',
            ...(this.config.speechPeers
              ? {
                  SSL_CERT_FILE: '/trust/livekit.pem',
                  NODE_EXTRA_CA_CERTS: '/trust/livekit.pem',
                }
              : {}),
          },
          stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
          execArgv: [],
          windowsHide: true,
        });
        const halt = () => {
          if (this.sessions.get(id)?.process === child) this.stop(id);
        };
        let checking = false;
        const timer = setInterval(async () => {
          if (checking) return;
          checking = true;
          try {
            const [active] = await this.db.query(
              `SELECT 1 FROM appointments a WHERE a.id=$1 AND a.arrival_id=$2 AND a.video_id=$3 AND a.${consent}='granted' AND ${openWindow}`,
              [id, arrival, row.video_id],
            );
            if (this.sessions.get(id) !== session) return;
            if (!active) return halt();
            if (child.connected) child.send('renew');
            const { status, turns, partial, transcriptOffset } = session;
            await this.link?.send(arrival, { status, turns, partial, transcriptOffset });
          } catch {
            halt();
          } finally {
            checking = false;
          }
        }, 1000).unref();
        const session: Active = {
          arrival,
          process: child,
          status: 'starting',
          transcriptOffset: 0,
          timer,
          turns: [],
          partial: {},
        };
        this.sessions.set(id, session);
        child.once('error', halt).once('exit', halt);
        child.on('message', (msg: Turn & { final: boolean; ready?: boolean }) => {
          if (this.sessions.get(id) !== session) return;
          if (msg.ready) {
            session.status = 'listening';
            return;
          }
          const { speaker, text, final, voice } = msg;
          if (
            (row.mode === 'in_person'
              ? speaker !== 'room'
              : !['patient', 'practitioner'].includes(speaker)) ||
            typeof text !== 'string' ||
            text.length > 1024
          )
            return halt();
          if (final) {
            delete session.partial[speaker];
            if (text) appendFinal(session, { speaker, text, ...(voice ? { voice } : {}) });
          } else session.partial[speaker] = text;
        });
        child.send({
          ...scribe,
          token,
          shared: row.mode === 'in_person',
          speechKey: this.config.providers?.speech,
        });
      });
    } catch {
      this.stop(id);
    }
  }
}
