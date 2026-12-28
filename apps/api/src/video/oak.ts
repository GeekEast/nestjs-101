import WebSocket from 'ws';

export interface Segment {
  voice: string;
  text: string;
}
type Result = {
  type: string;
  attaches_to?: string;
  alternatives?: { speaker?: string; content: string }[];
};

// Voice labels belong to one socket. A new microphone publication starts a new namespace.
export function segments(results: Result[]) {
  const parts: Segment[] = [];
  for (const item of results) {
    const word = item.alternatives?.[0];
    if (!word?.content || !['word', 'punctuation'].includes(item.type)) continue;
    const previous = parts.at(-1);
    const punctuation = item.type === 'punctuation';
    const voice =
      punctuation && previous
        ? previous.voice
        : word.speaker && /^S[0-9]{1,3}$/.test(word.speaker)
          ? word.speaker
          : 'unknown';
    if (
      previous &&
      previous.voice === voice &&
      previous.text.length + word.content.length < 900
    ) {
      previous.text += (punctuation && item.attaches_to !== 'next' ? '' : ' ') + word.content;
    } else parts.push({ voice, text: word.content });
  }
  return parts;
}

// Oak requires a client turn boundary. Send the full stream, including quiet
// speech. This energy threshold controls finalization only, never filtering.
export class Boundary {
  private samples = 0;
  private quiet = 0;
  next(frame: Int16Array) {
    let energy = 0;
    for (const sample of frame) energy += sample * sample;
    if (energy > frame.length * 160 * 160) this.quiet = 0;
    else if (!this.samples) return false;
    else this.quiet += frame.length;
    this.samples += frame.length;
    if (this.samples < 16000 * 12 && this.quiet < 11200) return false;
    this.samples = this.quiet = 0;
    return true;
  }
}

// Both live capture and synthetic replay use this exact recognition profile.
export const oakEndpoint = 'wss://au.rt.speechmatics.com/v2';
export const oakStart = JSON.stringify({
  message: 'StartRecognition',
  audio_format: { type: 'raw', encoding: 'pcm_s16le', sample_rate: 16000 },
  transcription_config: {
    language: 'multi',
    model: 'oak-1',
    diarization: 'speaker',
    speaker_diarization_config: { speaker_sensitivity: 0.82 },
    enable_partials: true,
  },
});

export function oakStream(
  key: string,
  receive: (parts: Segment[], final: boolean) => void,
  fail: () => void,
) {
  const socket = new WebSocket(oakEndpoint, {
    headers: { Authorization: 'Bearer ' + key },
    handshakeTimeout: 8000,
    maxPayload: 1024 * 1024,
    perMessageDeflate: false,
    followRedirects: false,
  });
  let closed = false,
    ready = false,
    seq = 0,
    ack = 0;
  const abort = () => {
    if (!closed) fail();
  };
  const deadline = setTimeout(abort, 12000);
  const boundary = new Boundary();
  let pending: Buffer[] = [];
  let buffered = 0;
  function audio(data: Buffer) {
    if (!ready) {
      buffered += data.length;
      if (buffered > 32000 * 5) return abort();
      pending.push(data);
      return;
    }
    if (
      socket.readyState !== WebSocket.OPEN ||
      socket.bufferedAmount > 160000 ||
      seq - ack >= 450
    )
      return abort();
    socket.send(data);
    seq++;
    if (boundary.next(new Int16Array(data.buffer, data.byteOffset, data.length / 2)))
      socket.send(JSON.stringify({ message: 'ForceEndOfUtterance' }));
  }
  socket.on('open', () => socket.send(oakStart));
  socket.on('error', abort).on('close', abort);
  socket.on('message', (raw) => {
    if (closed) return;
    try {
      const event = JSON.parse(raw.toString());
      switch (event.message) {
        case 'RecognitionStarted':
          clearTimeout(deadline);
          ready = true;
          for (const chunk of pending) audio(chunk);
          pending = [];
          break;
        case 'AudioAdded':
          ack = event.seq_no;
          break;
        case 'AddPartialTranscript':
        case 'AddTranscript':
          receive(segments(event.results), event.message === 'AddTranscript');
          break;
        case 'Error':
        case 'EndOfTranscript':
          abort();
      }
    } catch {
      abort();
    }
  });
  return {
    write(frame: Int16Array) {
      if (!closed)
        audio(
          Buffer.from(
            frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength),
          ),
        );
    },
    close() {
      closed = true;
      clearTimeout(deadline);
      pending = [];
      socket.terminate();
    },
  };
}
