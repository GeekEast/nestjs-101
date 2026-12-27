// A disposable subscriber receives a room grant and, only in Dev, the speech credential.
import { oakStream } from './oak';
// Separate decoding state per track preserves overlapping speech and re-joins.
import {
  Room,
  RoomEvent,
  AudioStream,
  TrackSource,
  type RemoteParticipant,
  type RemoteTrackPublication,
  type RemoteTrack,
} from '@livekit/rtc-node';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Speaker } from './scribe';

interface Stream {
  acceptWaveform(frame: { samples: Float32Array; sampleRate: number }): void;
}
interface Recognizer {
  createStream(): Stream;
  isReady(s: Stream): boolean;
  decode(s: Stream): void;
  getResult(s: Stream): { text: string };
  isEndpoint(s: Stream): boolean;
  reset(s: Stream): void;
}
const { OnlineRecognizer } = createRequire(__filename)('sherpa-onnx-node') as {
  OnlineRecognizer: new (config: unknown) => Recognizer;
};
const fail = () => process.exit(1);
let lease = Date.now() + 8000;
process.on('disconnect', fail);
setInterval(() => {
  if (Date.now() > lease) fail();
}, 500);
process.on('message', (msg) => {
  if (msg === 'renew') lease = Date.now() + 4000;
});
type Job = { dir: string; token: string; url: string; shared: boolean; speechKey?: string };
process.once('message', (job: Job) => void listen(job).catch(fail));

async function listen({ dir, token, url, shared, speechKey }: Job) {
  const file = (n: string) => join(dir, n + '-epoch-99-avg-1.int8.onnx');
  const model = speechKey
    ? undefined
    : new OnlineRecognizer({
        featConfig: { sampleRate: 16000, featureDim: 80 },
        modelConfig: {
          transducer: {
            encoder: file('encoder'),
            decoder: file('decoder'),
            joiner: file('joiner'),
          },
          tokens: join(dir, 'tokens.txt'),
          numThreads: 1,
          provider: 'cpu',
          debug: 0,
        },
        enableEndpoint: 1,
        rule2MinTrailingSilence: 0.7,
        rule3MinUtteranceLength: 12,
      });
  const room = new Room();
  const tracks = new Map<Speaker, RemoteTrack>();
  const allowed = (
    person: RemoteParticipant,
    pub: RemoteTrackPublication,
  ): Speaker | undefined => {
    if (pub.source !== TrackSource.SOURCE_MICROPHONE) return;
    if (shared) return person.identity === 'room' ? 'room' : undefined;
    if (person.identity === 'patient' || person.identity === 'practitioner')
      return person.identity;
  };
  const subscribe = (pub: RemoteTrackPublication, person: RemoteParticipant) => {
    if (allowed(person, pub)) pub.setSubscribed(true);
  };
  let publication = 0;
  const sockets = new Map<Speaker, ReturnType<typeof oakStream>>();
  async function read(track: RemoteTrack, speaker: Speaker) {
    tracks.set(speaker, track);
    const reader = new AudioStream(track, 16000, 1).getReader();
    if (speechKey) {
      sockets.get(speaker)?.close();
      const mic = ++publication;
      const socket = oakStream(
        speechKey,
        (parts, final) => {
          if (Date.now() > lease) return fail();
          if (tracks.get(speaker) !== track) return;
          if (final) {
            process.send?.({ speaker, text: '', final: true });
            for (const { voice, text } of parts)
              process.send?.({ speaker, text, voice: mic + '-' + voice, final: true });
          } else
            process.send?.({
              speaker,
              text: parts
                .map((part) => part.text)
                .join(' ')
                .slice(0, 1024),
              final: false,
            });
        },
        fail,
      );
      sockets.set(speaker, socket);
      try {
        while (tracks.get(speaker) === track) {
          const { value, done } = await reader.read();
          if (done || tracks.get(speaker) !== track) break;
          if (Date.now() > lease) fail();
          socket.write(value.data);
        }
      } finally {
        socket.close();
        if (tracks.get(speaker) === track) {
          sockets.delete(speaker);
          tracks.delete(speaker);
          process.send?.({ speaker, text: '', final: true });
        }
        await reader.cancel();
      }
      return;
    }
    if (!model) return fail();
    const stream = model.createStream();
    let last = '';
    try {
      while (tracks.get(speaker) === track) {
        const { value, done } = await reader.read();
        if (done || tracks.get(speaker) !== track) break;
        if (Date.now() > lease) fail();
        const samples = Float32Array.from(value.data, (x) => x / 32768);
        stream.acceptWaveform({ samples, sampleRate: 16000 });
        while (model.isReady(stream)) {
          model.decode(stream);
          const final = model.isEndpoint(stream);
          const text = model.getResult(stream).text.trim().toLowerCase();
          if (final || last !== text) process.send?.({ speaker, text, final });
          last = final ? '' : text;
          if (final) model.reset(stream);
        }
      }
    } finally {
      if (tracks.get(speaker) === track) {
        tracks.delete(speaker);
        process.send?.({ speaker, text: '', final: true });
      }
      await reader.cancel();
    }
  }
  room.on(RoomEvent.Disconnected, fail);
  room.on(RoomEvent.TrackPublished, subscribe);
  room.on(RoomEvent.TrackSubscribed, (track, pub, person) => {
    const speaker = allowed(person, pub);
    if (!speaker) return fail();
    void read(track, speaker).catch(fail);
  });
  await room.connect(url, token, { autoSubscribe: false, dynacast: false });
  for (const person of room.remoteParticipants.values())
    for (const pub of person.trackPublications.values()) subscribe(pub, person);
  process.send?.({ ready: true });
}
