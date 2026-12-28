import { clip, clips, extra, synthesise, type Recording } from './speech-cases';

export const rapid = clip(
  extra(
    'rapid-switch',
    [
      'I am the patient and my wrist hurts.',
      'I take warfarin.',
      'As your doctor I measured a pulse of seventy two beats per minute.',
    ],
    {
      subjective: { text: 'Wrist pain.', sources: [1], checks: [/wrist/i, /hurt|pain|sore/i] },
      objective: { text: 'Pulse 72 bpm.', sources: [3], checks: [/\b72\b|seventy.two/i] },
    },
    [/warfarin|coumadin|anticoagula/i],
  ),
  [/wrist/, /warfarin/, /pulse/],
  [],
  ['patient', 'practitioner', 'practitioner'],
);

export const interruption = clip(
  extra(
    'overlap',
    [
      'I am the patient and I have a question.',
      'Could this be pneumonia?',
      'As your doctor I suspect bronchitis.',
    ],
    {
      assessment: {
        text: 'Suspected bronchitis.',
        sources: [3],
        checks: [/bronchitis/i, /suspect|possib|likely|provisional/i],
      },
    },
    [/pneumonia/i],
  ),
  [/pneumonia/, /bronchitis/],
  [],
  ['patient', 'practitioner', 'practitioner'],
);

// Change the acoustic gap before the second turn. Keep the words and labels fixed.
export function retime(rec: Recording, gap: number): Recording {
  const source = rec.tracks.get('room')!;
  const spans = structuredClone(rec.spans);
  const shift = Math.round((spans[0].end + gap - spans[1].start) * 16000);
  const samples = rec.samples + shift;
  const pcm = new Int16Array(samples);
  for (const [i, span] of spans.entries()) {
    const from = Math.round(span.start * 16000);
    const until = Math.round(span.end * 16000);
    const delta = i ? shift : 0;
    for (let n = from; n < until; n++)
      pcm[n + delta] = Math.round(pcm[n + delta] + source[n] / 2);
    span.start += delta / 16000;
    span.end += delta / 16000;
  }
  return { ...rec, samples, spans, tracks: new Map([['room', pcm]]) };
}

export function noisy(rec: Recording): Recording {
  const source = rec.tracks.get('room')!;
  const rms = Math.sqrt(source.reduce((s, x) => s + x * x, 0) / source.length);
  const level = rms / 10 ** (12 / 20);
  let seed = 42;
  const pcm = source.map((x, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise =
      Math.sin((2 * Math.PI * 120 * i) / 16000) + Math.sqrt(6) * (seed / 2 ** 32 - 0.5);
    return Math.round(Math.max(-32768, Math.min(32767, x + level * noise)));
  });
  const scenario = { ...rec.clip.scenario, id: 'background-noise' };
  return { ...rec, clip: { ...rec.clip, scenario }, tracks: new Map([['room', pcm]]) };
}

export function suite() {
  const all = synthesise([...clips, rapid, interruption]);
  const base = all.slice(0, clips.length);
  return [
    base[0],
    base[1],
    base[8],
    base[9],
    retime(all[clips.length], 0.12),
    retime(all[clips.length + 1], -0.4),
    noisy(base[0]),
    ...base.slice(2, 8),
  ];
}
