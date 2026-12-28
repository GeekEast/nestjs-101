import WebSocket from 'ws';
import { setTimeout as delay } from 'node:timers/promises';
import { Boundary, oakEndpoint, oakStart, segments } from '../../src/video/oak';
import type { Turn } from '../../src/video/scribe';
import type { Recording, Span } from './speech-cases';

type Word = Parameters<typeof segments>[0][number] & { start_time: number; end_time: number };
export type TimedTurn = { turn: Turn; words: Span[] };

export function timedSegments(
  speaker: Turn['speaker'],
  publication: number,
  results: Word[],
): TimedTurn[] {
  const parts = segments(results);
  const rows = parts.map((p) => ({
    turn: { speaker, text: p.text, voice: publication + '-' + p.voice },
    words: [] as Span[],
  }));
  let index = 0;
  for (const word of results) {
    const alt = word.alternatives?.[0];
    if (word.type !== 'word' || !alt?.content) continue;
    if (
      !Number.isFinite(word.start_time) ||
      !Number.isFinite(word.end_time) ||
      word.start_time < 0 ||
      word.end_time < word.start_time
    )
      throw Error('Oak did not supply word timing');
    const label = segments([word])[0].voice;
    while (index < parts.length && parts[index].voice !== label) index++;
    if (!rows[index]) throw Error('Unexpected segment ordering');
    rows[index].words.push({ start: word.start_time, end: word.end_time, label });
  }
  return rows;
}

export class OakBusy extends Error {}

// A prior socket may still occupy a session slot after EndOfTranscript.
// Never repeat model inference or a stream that was already accepted.
export async function onCapacity<T>(
  open: () => Promise<T>,
  wait: (ms: number) => Promise<void> = delay,
) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await open();
    } catch (error) {
      if (!(error instanceof OakBusy) || attempt === 2) throw error;
      await wait(6000 * (attempt + 1));
    }
  }
}

// Replay the same PCM clock on each published track. Preserve the application
// frame boundaries and flush the very last final transcript before disconnecting.
function track(
  key: string,
  speaker: Turn['speaker'],
  publication: number,
  pcm: Int16Array,
  received: TimedTurn[],
  boundary: Pick<Boundary, 'next'>,
) {
  return new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(oakEndpoint, {
      headers: { Authorization: 'Bearer ' + key },
      handshakeTimeout: 8000,
      maxPayload: 1024 * 1024,
      perMessageDeflate: false,
      followRedirects: false,
    });
    let seq = 0,
      ack = 0,
      offset = 0,
      closed = false;
    let timer: NodeJS.Timeout;
    const deadline = setTimeout(() => finish('Oak timeout'), 45000);
    function finish(error?: string | OakBusy) {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      clearTimeout(deadline);
      socket.terminate();
      if (error) reject(typeof error === 'string' ? Error(error) : error);
      else resolve();
    }
    function send() {
      if (closed) return;
      // Five 20 ms frames every 25 ms, bounded by the same ACK window as live capture.
      for (
        let i = 0;
        i < 5 && offset < pcm.length && seq - ack < 440 && socket.bufferedAmount < 150000;
        i++
      ) {
        const frame = pcm.subarray(offset, offset + 320);
        socket.send(Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength));
        seq++;
        offset += frame.length;
        if (boundary.next(frame))
          socket.send(JSON.stringify({ message: 'ForceEndOfUtterance' }));
      }
      if (offset === pcm.length)
        socket.send(JSON.stringify({ message: 'EndOfStream', last_seq_no: seq }));
      else timer = setTimeout(send, 25);
    }
    socket.on('open', () => socket.send(oakStart));
    socket
      .on('error', () => finish('Oak connection failed'))
      .on('close', () => finish('Oak closed early'));
    socket.on('message', (raw) => {
      if (closed) return;
      try {
        const event = JSON.parse(raw.toString());
        switch (event.message) {
          case 'RecognitionStarted':
            send();
            break;
          case 'AudioAdded':
            ack = event.seq_no;
            break;
          case 'AddTranscript':
            received.push(...timedSegments(speaker, publication, event.results));
            break;
          case 'EndOfTranscript':
            finish();
            break;
          case 'Error':
            finish(
              event.type === 'quota_exceeded' && seq === 0
                ? new OakBusy('Oak concurrency limit')
                : 'Oak rejected the stream',
            );
            break;
        }
      } catch {
        finish('Invalid Oak result or missing timestamps');
      }
    });
  });
}

export async function recognise(
  recording: Recording,
  key: string,
  detector: () => Pick<Boundary, 'next'> = () => new Boundary(),
) {
  const received: TimedTurn[] = [];
  await Promise.all(
    [...recording.tracks].map(([speaker, pcm], i) =>
      onCapacity(() => track(key, speaker, i + 1, pcm, received, detector())),
    ),
  );
  return received.slice(-240);
}
