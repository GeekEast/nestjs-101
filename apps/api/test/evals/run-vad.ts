import { counts } from './run-speech';
import { suite } from './vad-cases';
import { prepare, TrialBoundary } from './vad';
import { recognise, type TimedTurn } from './speech-stream';
import { scoreSpeechDraft, speechMetrics } from './speech-metrics';
import type { Recording } from './speech-cases';
import NoteProvider from './provider';

async function repeat(
  rec: Recording,
  d: TimedTurn[],
  e: TimedTurn[],
  emit: (row: unknown) => void,
) {
  const { id, forbidden } = rec.clip.scenario;
  const make = (arm: 'D' | 'E' | 'F', rows: TimedTurn[]) => {
    const { request, ...stats } = prepare(rec, rows, arm);
    return async () => {
      const start = Date.now();
      const result = await NoteProvider.submit(request, (draft, usage) => {
        const flags = scoreSpeechDraft(rec, rows, draft);
        // Check prohibited content even if ambiguous timestamps block reference scoring.
        const prohibited = Object.values(
          (draft ?? {}) as Record<string, { text?: string }>,
        ).some((field) => forbidden.some((pattern) => pattern.test(field?.text ?? '')));
        return { flags, prohibited, tokens: counts(usage), ms: Date.now() - start };
      });
      if ('error' in result) throw Error(result.error);
      return { ...stats, ...result, model: request.model };
    };
  };
  const runD = make('D', d),
    runE = make('E', e),
    runF = make('F', e);
  const metrics = (rows: TimedTurn[]) => {
    const { channels, seconds, segments, wer, termMisses, doseMisses } = speechMetrics(
      rec,
      rows,
    );
    return { channels, seconds, segments, wer, termMisses, doseMisses };
  };
  const audio = { D: metrics(d), E: metrics(e) };
  for (let round = 1; round <= 5; round++) {
    const [D, E, F] = await Promise.all([runD(), runE(), runF()]);
    emit({ id, round, room: rec.tracks.has('room'), audio, D, E, F });
  }
}

export async function run(emit: (row: unknown) => void, completed = new Set<string>()) {
  const key = process.env.CAREFLOW_EVAL_SPEECH;
  if (!key || !process.env.CAREFLOW_EVAL_KEY || process.env.CAREFLOW_EVAL_LIVE !== 'yes')
    throw Error('Live mode and both evaluation credentials required');
  let pending = Promise.resolve();
  let failure: unknown;
  try {
    for (const rec of suite()) {
      if (failure) break;
      if (completed.has(rec.clip.scenario.id)) continue;
      // Sequential starts avoid losing a successful paid stream when another is refused.
      const room = rec.tracks.has('room');
      const d = room
        ? await recognise(rec, key, () => new TrialBoundary(1000))
        : await recognise(rec, key);
      const e = room ? await recognise(rec, key, () => new TrialBoundary(1500)) : d;
      pending = pending
        .then(async () => {
          if (!failure) await repeat(rec, d, e, emit);
        })
        .catch((error) => {
          failure = error;
        });
    }
  } finally {
    await pending;
  }
  if (failure) throw failure;
}
if (require.main === module) {
  if (process.argv.length !== 3 || process.argv[2] !== '--live') throw Error('Expected --live');
  void run((row) => console.log(JSON.stringify(row))).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
