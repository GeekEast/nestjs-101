import { noteRequest } from '../../src/care/note-templates';
import { cuts, groupedRequest, groupRows } from './segmentation';
import type { Recording } from './speech-cases';
import { origin } from './speech-metrics';
import type { TimedTurn } from './speech-stream';

// Keep the live energy threshold and twelve second cap. Vary silence only.
export class TrialBoundary {
  private samples = 0;
  private quiet = 0;
  constructor(private readonly ms: 700 | 1000 | 1500) {}
  next(frame: Int16Array) {
    const energy = frame.reduce((total, x) => total + x * x, 0);
    if (energy > frame.length * 160 * 160) this.quiet = 0;
    else if (!this.samples) return false;
    else this.quiet += frame.length;
    this.samples += frame.length;
    if (this.samples < 192000 && this.quiet < 16 * this.ms) return false;
    this.samples = this.quiet = 0;
    return true;
  }
}

export function continuation(group: TimedTurn[], next: TimedTurn) {
  const previous = group
    .map((r) => r.turn.text)
    .join(' ')
    .trim();
  const text = next.turn.text.trim();
  if (
    /[?]/.test(previous + ' ' + text) ||
    /^(?:could|would|can|should|is|are|do|does|what|why|how|when|sorry|wait|actually)\b/i.test(
      text,
    )
  )
    return false;
  if (
    /^(?:i am|i['’]m|as) (?:the |your |a )?(?:treating )?(?:patient|clinician|doctor|gp)\b/i.test(
      text,
    )
  )
    return false;
  const intro =
    /^(?:i am|i['’]m) (?:the |your |a )?(?:treating )?(?:patient|clinician|doctor|gp)[.!,:]*$/i.test(
      previous,
    );
  if (intro) return /^(?:i|my|we|our)\b/i.test(text);
  if (/[.!]$/.test(previous)) return false;
  const gap = next.words[0].start - group.at(-1)!.words.at(-1)!.end;
  return gap < 0.65 || /\b(and|but|the|to|of|a|at|with)$/i.test(previous);
}

export function prepare(rec: Recording, rows: TimedTurn[], arm: 'D' | 'E' | 'F') {
  const raw = noteRequest(
    rec.clip.scenario.template,
    rows.map((r) => r.turn),
  );
  const pcm = rec.tracks.get('room');
  if (!pcm) return { request: raw, groups: rows.length, crossings: 0, cuts: 0 };
  const ms = arm === 'D' ? 1000 : 1500;
  const times = cuts(pcm, new TrialBoundary(ms));
  const groups = groupRows(rows, times, ms / 1000, arm === 'F' ? continuation : undefined);
  const request = groupedRequest(raw, groups);
  // Scoring only. Inspect accidental cross-turn joins after building the request.
  const crossings = groups.filter(
    (group) => new Set(group.flatMap((r) => origin(rec, r)).filter(Boolean)).size > 1,
  ).length;
  return { request, groups: groups.length, crossings, cuts: times.length };
}
