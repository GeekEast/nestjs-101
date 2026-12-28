import { clips, synthesise, type Recording } from './speech-cases';
import { recognise, type TimedTurn } from './speech-stream';
import { scoreSpeechDraft, speechMetrics } from './speech-metrics';
import { counts } from './run-speech';
import { variants } from './segmentation';
import NoteProvider from './provider';

async function repeat(rec: Recording, rows: TimedTurn[], emit: (row: unknown) => void) {
  const { template, id } = rec.clip.scenario;
  const options = variants(template, rows, rec.tracks.get('room'));
  const metrics = speechMetrics(rec, rows);
  const generate = async (option: typeof options.A) => {
    const start = Date.now();
    const response = await NoteProvider.submit(option.request, (payload, usage) => ({
      flags: scoreSpeechDraft(rec, option.rows, payload),
      tokens: counts(usage),
      ms: Date.now() - start,
    }));
    if ('error' in response) throw Error(response.error);
    return response;
  };
  for (let round = 1; round <= 5; round++) {
    const [A, B, C] = await Promise.all([
      generate(options.A),
      generate(options.B),
      generate(options.C),
    ]);
    emit({
      id,
      round,
      model: options.A.request.model,
      ...metrics,
      groups: options.B.rows.length,
      A,
      B,
      C,
    });
  }
}

export async function run(emit: (row: unknown) => void) {
  const key = process.env.CAREFLOW_EVAL_SPEECH;
  if (!key || !process.env.CAREFLOW_EVAL_KEY || process.env.CAREFLOW_EVAL_LIVE !== 'yes')
    throw Error('Live mode and both evaluation credentials required');
  const recordings = synthesise(clips).sort(
    (a, b) => Number(b.tracks.has('room')) - Number(a.tracks.has('room')),
  );
  // Overlap recognition with at most one model triplet. Never retry a paid generation.
  let pending = Promise.resolve();
  let failure: unknown;
  try {
    for (const rec of recordings) {
      if (failure) break;
      const rows = await recognise(rec, key);
      pending = pending
        .then(async () => {
          if (!failure) await repeat(rec, rows, emit);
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
