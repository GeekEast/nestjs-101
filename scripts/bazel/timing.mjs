import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

// Repository work can overlap analysis and execution. Count wall time only once.
// Keep file names, labels, commands and credentials out of the report.
export function timings(events) {
  const spans = events
    .filter(
      (e) =>
        e.cat === 'Fetching repository' &&
        Number.isFinite(e.ts) &&
        Number.isFinite(e.dur) &&
        e.dur > 0,
    )
    .sort((a, b) => a.ts - b.ts);
  let total = 0,
    longest = 0,
    end = -Infinity;
  for (const { ts, dur } of spans) {
    const next = ts + dur;
    total += Math.max(0, next - Math.max(end, ts));
    end = Math.max(end, next);
    longest = Math.max(longest, dur);
  }
  const finish = events.find(
    (e) => e.cat === 'build phase marker' && e.name === 'Complete build',
  );
  return {
    bazelMs: Number.isFinite(finish?.ts) ? Math.round(finish.ts / 1000) : null,
    repositoryMs: Math.round(total / 1000),
    longestRepositoryMs: Math.round(longest / 1000),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { traceEvents } = JSON.parse(gunzipSync(readFileSync(process.argv[2])));
    console.log('Bazel timings', timings(traceEvents));
  } catch {
    console.warn('Bazel timings unavailable');
  }
}
