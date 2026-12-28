import { noteRequest } from '../../src/care/note-templates';
import { clips, synthesise, type Recording } from './speech-cases';
import { recognise } from './speech-stream';
import { speechMetrics, scoreSpeechDraft } from './speech-metrics';
import { grade } from './grader';
import NoteProvider from './provider';

export function counts(value: unknown) {
  const usage = value as {
    input_tokens: number;
    output_tokens: number;
    input_tokens_details: {
      cached_tokens: number;
      cache_write_tokens?: number;
      cache_write_tokens_details?: { ttl_12h_tokens?: number };
    };
  };
  const d = usage.input_tokens_details;
  const result = {
    input: usage.input_tokens,
    output: usage.output_tokens,
    cached: d.cached_tokens,
    write: d.cache_write_tokens ?? 0,
    long: d.cache_write_tokens_details?.ttl_12h_tokens ?? 0,
  };
  if (Object.values(result).some((x) => !Number.isSafeInteger(x) || x < 0))
    throw Error('Invalid usage');
  return result;
}

export async function evaluate(rec: Recording, round: number, key: string) {
  const start = Date.now();
  const rows = await recognise(rec, key);
  const recognitionMs = Date.now() - start;
  const s = rec.clip.scenario;
  const metrics = speechMetrics(rec, rows);
  const generate = async (audio: boolean) => {
    const request = noteRequest(s.template, audio ? rows.map((r) => r.turn) : s.turns);
    const before = Date.now();
    const response = await NoteProvider.submit(request, (payload, usage) => ({
      flags: audio ? scoreSpeechDraft(rec, rows, payload) : grade(s, payload),
      tokens: counts(usage),
      ms: Date.now() - before,
    }));
    if ('error' in response) throw Error(response.error);
    return response;
  };
  const [control, audio] = await Promise.all([generate(false), generate(true)]);
  return {
    round,
    id: s.id,
    model: noteRequest(s.template, s.turns).model,
    ...metrics,
    recognitionMs,
    control,
    audio,
  };
}

type Trial = Awaited<ReturnType<typeof evaluate>>;

// Pool word and frame counts rather than averaging ratios for unequal clips.
export function summary(rows: Trial[]) {
  const sum = (f: (row: Trial) => number) => rows.reduce((total, row) => total + f(row), 0);
  const rate = (errors: number, total: number) => (total ? errors / total : null);
  const der = (kind: 'der' | 'der250') =>
    rate(
      sum((row) => {
        const d = row[kind];
        return d ? d.miss + d.alarm + d.confusion : 0;
      }),
      sum((row) => row[kind]?.reference ?? 0),
    );
  const controlPasses = sum((row) => Number(row.control.flags.length === 0));
  const audioPasses = sum((row) => Number(row.audio.flags.length === 0));
  const both = sum((row) => Number(!row.control.flags.length && !row.audio.flags.length));
  const terms = sum((row) => row.terms),
    doses = sum((row) => row.doses);
  return {
    trials: rows.length,
    controlPasses,
    audioPasses,
    paired: {
      both,
      controlOnly: controlPasses - both,
      audioOnly: audioPasses - both,
      neither: rows.length - controlPasses - audioPasses + both,
    },
    wer: rate(
      sum((r) => r.wer.errors),
      sum((r) => r.wer.reference),
    ),
    literalWer: rate(
      sum((r) => r.literal.errors),
      sum((r) => r.literal.reference),
    ),
    termRecall: rate(terms - sum((r) => r.termMisses.length), terms),
    doseRecall: rate(doses - sum((r) => r.doseMisses.length), doses),
    der: der('der'),
    der250: der('der250'),
    streamSeconds: sum((r) => r.seconds * r.channels),
  };
}

async function main() {
  const key = process.env.CAREFLOW_EVAL_SPEECH;
  if (
    process.argv.length !== 3 ||
    process.argv[2] !== '--live' ||
    !key ||
    !process.env.CAREFLOW_EVAL_KEY ||
    process.env.CAREFLOW_EVAL_LIVE !== 'yes'
  )
    throw Error(
      'Speech evaluation requires explicit live mode and both evaluation credentials',
    );
  const recordings = synthesise(clips);
  const rows: Trial[] = [];
  for (let round = 1; round <= 5; round++) {
    // One encounter at a time, at most two concurrent realtime microphones.
    for (const rec of recordings) {
      const result = await evaluate(rec, round, key);
      rows.push(result);
      console.log(JSON.stringify(result));
    }
  }
  console.error(
    JSON.stringify({
      overall: summary(rows),
      room: summary(rows.filter((r) => r.der)),
      video: summary(rows.filter((r) => !r.der)),
    }),
  );
}

if (require.main === module)
  void main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
