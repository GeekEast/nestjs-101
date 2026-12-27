// A disposable subscriber. Only the short-lived room grant crosses IPC.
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
process.once(
  'message',
  (job: { dir: string; token: string; url: string }) => void listen(job).catch(fail),
);

async function listen({ dir, token, url }: { dir: string; token: string; url: string }) {
  const file = (n: string) => join(dir, n + '-epoch-99-avg-1.int8.onnx');
  const model = new OnlineRecognizer({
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
    if (person.identity === 'patient' || person.identity === 'practitioner')
      return person.identity;
  };
  const subscribe = (pub: RemoteTrackPublication, person: RemoteParticipant) => {
    if (allowed(person, pub)) pub.setSubscribed(true);
  };
  async function read(track: RemoteTrack, speaker: Speaker) {
    tracks.set(speaker, track);
    const stream = model.createStream();
    const reader = new AudioStream(track, 16000, 1).getReader();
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
