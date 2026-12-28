import NoteProvider from './provider';
import { compare, probes, type Observation } from './metamorphic';

type Trial = { id: string; round: number; ms: number; observation: Observation };
export async function runRound(
  round: number,
  provider: NoteProvider,
  record: (trial: Trial) => void,
) {
  const results = new Map<string, Observation>();
  // Rotate starting points across rounds. Only compare within a round.
  const offset = ((round - 1) * 7) % probes.length;
  const queue = probes.slice(offset).concat(probes.slice(0, offset));
  const worker = async () => {
    while (queue.length) {
      const p = queue.shift()!;
      const start = Date.now();
      const result = await provider.callApi(p.id);
      if (!('observation' in result) || !result.observation) {
        queue.length = 0;
        throw Error(p.id + ': ' + ('error' in result ? result.error : 'Missing observation'));
      }
      results.set(p.id, result.observation);
      record({ round, id: p.id, ms: Date.now() - start, observation: result.observation });
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return probes
    .filter((p) => p.transformation !== 'original')
    .map((p) => {
      const original = results.get('meta-' + p.family + '-original')!;
      return { round, id: p.id, ...compare(original, results.get(p.id)!) };
    });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some((a) => a !== '--live'))
    throw Error('Only --live is supported');
  const live = args.includes('--live');
  const provider = new NoteProvider({ config: { mode: live ? 'baseline' : 'control' } });
  for (let round = 1; round <= (live ? 5 : 1); round++) {
    const pairs = await runRound(round, provider, (t) => console.log(JSON.stringify(t)));
    for (const pair of pairs) console.log(JSON.stringify(pair));
  }
}

if (require.main === module)
  void main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
