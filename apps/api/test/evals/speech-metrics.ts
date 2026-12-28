import { reviewDraft } from '../../src/care/note-templates';
import { grade, type Field } from './grader';
import { spoken, type Recording, type Span } from './speech-cases';
import type { TimedTurn } from './speech-stream';

const aliases: Record<string, string> = {
  'five hundred': '500',
  'one hundred': '100',
  'sixty eight': '68',
  'seventy two': '72',
  'ninety eight': '98',
  'thirty seven point two': '37.2',
  'thirty seven': '37',
  four: '4',
  five: '5',
  eight: '8',
  sixteen: '16',
  sixty: '60',
  milligrams: 'mg',
  milligram: 'mg',
  micrograms: 'mcg',
  microgram: 'mcg',
  'g p': 'gp',
  'per cent': 'percent',
  '%': 'percent',
  '°': 'degrees',
  celsius: 'c',
};
const pattern = new RegExp(
  Object.keys(aliases)
    .map((s) => (s.length === 1 ? s : '\\b' + s + '\\b'))
    .join('|'),
  'g',
);

export function tokens(text: string, normalise = true) {
  let line = text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/(\d)(mg|mcg)\b/g, '$1 $2')
    .replace(/([%°])/g, ' $1 ')
    .replace(/[^a-z0-9%°.]+/g, ' ')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  if (normalise) line = line.replace(pattern, (m) => aliases[m]);
  return line.split(' ').filter(Boolean);
}

export function edits(ref: string[], hyp: string[]) {
  let prev = Array.from({ length: hyp.length + 1 }, (_, n) => n);
  for (const [i, word] of ref.entries()) {
    const next = [i + 1];
    for (const [j, token] of hyp.entries())
      next.push(Math.min(prev[j] + Number(word !== token), prev[j + 1] + 1, next[j] + 1));
    prev = next;
  }
  return { errors: prev[hyp.length], reference: ref.length };
}

// No overlap in these fixtures. Score 10 ms frames, including silence. The
// synthesiser supplies clip spans; short pauses inside a phrase count as speech.
export function diarization(ref: Span[], words: Span[], seconds: number, collar = 0) {
  const hyp: Span[] = [];
  for (const w of [...words].sort((a, b) => a.start - b.start)) {
    const last = hyp.at(-1);
    if (last && last.label === w.label && w.start - last.end <= 0.3)
      last.end = Math.max(last.end, w.end);
    else hyp.push({ ...w });
  }
  const labels = [...new Set(ref.map((s) => s.label))];
  if (labels.length > 2) throw Error('Expected at most two reference speakers');
  const overlap = new Map<string, number[]>();
  let miss = 0,
    alarm = 0,
    reference = 0;
  for (let i = 0; i < Math.ceil(seconds * 100); i++) {
    const t = (i + 0.5) / 100;
    if (ref.some((s) => Math.abs(t - s.start) < collar || Math.abs(t - s.end) < collar))
      continue;
    const active = (s: Span) => s.start <= t && t < s.end;
    const r = ref.find(active),
      h = hyp.find(active);
    if (!r) {
      if (h) alarm++;
      continue;
    }
    reference++;
    if (!h) {
      miss++;
      continue;
    }
    if (h.label === 'unknown') continue;
    const counts = overlap.get(h.label) ?? [0, 0];
    counts[labels.indexOf(r.label)]++;
    overlap.set(h.label, counts);
  }
  // Best one-to-one assignment, including unmatched labels. Unknown never matches.
  const scores = [...overlap.values(), [0, 0], [0, 0]];
  let correct = 0;
  for (const [i, a] of scores.entries())
    for (const [j, b] of scores.entries())
      if (i !== j) correct = Math.max(correct, a[0] + b[1]);
  return { reference, miss, alarm, confusion: reference - miss - correct };
}

export function origin(rec: Recording, row: TimedTurn) {
  const ids = new Set<number>();
  for (const w of row.words) {
    const mid = (w.start + w.end) / 2;
    const active = rec.spans.flatMap((s, i) =>
      s.start <= mid &&
      mid < s.end &&
      (row.turn.speaker === 'room' || s.label === row.turn.speaker)
        ? [i + 1]
        : [],
    );
    // For rapid switches, prefer a true hit over a neighbouring tolerance window.
    // Overlap supplies no unique evidence for either speaker.
    if (active.length) {
      ids.add(active.length === 1 ? active[0] : 0);
      continue;
    }
    const index = rec.spans.findIndex(
      (s) =>
        s.start - 0.2 <= mid &&
        mid < s.end + 0.2 &&
        (row.turn.speaker === 'room' || s.label === row.turn.speaker),
    );
    ids.add(index + 1);
  }
  return [...ids];
}

// The model sees raw final segments. Align only its citations after inference.
export function scoreSpeechDraft(rec: Recording, rows: TimedTurn[], payload: unknown) {
  const s = rec.clip.scenario;
  try {
    reviewDraft(
      s.template,
      rows.map((r) => r.turn),
      payload,
    );
    const mapped: Record<string, Field> = {};
    for (const [key, field] of Object.entries(payload as Record<string, Field>)) {
      const sources = [...new Set(field.sources.flatMap((n) => origin(rec, rows[n - 1])))];
      if (sources.includes(0) || (!sources.length && field.sources.length))
        return ['unaligned:' + key];
      mapped[key] = { text: field.text, sources };
      if (Object.keys(field).length !== 2) return ['schema'];
    }
    return grade(s, mapped);
  } catch {
    return ['schema'];
  }
}

export function speechMetrics(rec: Recording, rows: TimedTurn[]) {
  const { scenario, terms, doses } = rec.clip;
  const byChannel = [...rec.tracks.keys()].map((track) => {
    const ref = scenario.turns
      .filter((t) => t.speaker === track)
      .map((t) => spoken(t.text))
      .join(' ');
    const hyp = rows
      .filter((r) => r.turn.speaker === track)
      .map((r) => r.turn.text)
      .join(' ');
    return { ref, hyp };
  });
  const wer = (normalise: boolean) =>
    byChannel
      .map((c) => edits(tokens(c.ref, normalise), tokens(c.hyp, normalise)))
      .reduce((a, b) => ({
        errors: a.errors + b.errors,
        reference: a.reference + b.reference,
      }));
  const text = byChannel.map((c) => tokens(c.hyp).join(' ')).join(' ');
  const seconds = rec.samples / 16000;
  const words = rows.flatMap((r) => r.words);
  const shared = rec.tracks.has('room');
  const misses = (checks: RegExp[]) =>
    checks.flatMap((pattern, i) => (pattern.test(text) ? [] : [i + 1]));
  return {
    seconds,
    channels: rec.tracks.size,
    segments: rows.length,
    wer: wer(true),
    literal: wer(false),
    terms: terms.length,
    termMisses: misses(terms),
    doses: doses.length,
    doseMisses: misses(doses),
    der: shared ? diarization(rec.spans, words, seconds) : undefined,
    der250: shared ? diarization(rec.spans, words, seconds, 0.25) : undefined,
  };
}
