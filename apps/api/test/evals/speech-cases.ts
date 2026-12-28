import { spawnSync } from 'node:child_process';
import { soap } from '../../src/care/note-templates';
import type { Scenario } from './grader';
import { probes } from './metamorphic';

export type Talker = 'patient' | 'practitioner';
export type Clip = { scenario: Scenario; talkers: Talker[]; terms: RegExp[]; doses: RegExp[] };

export const extra = (
  id: string,
  lines: string[],
  facts: Scenario['facts'],
  forbidden: RegExp[],
): Scenario => ({
  id,
  split: 'holdout',
  template: soap,
  turns: lines.map((text, i) => ({ text, voice: 'S' + ((i % 2) + 1), speaker: 'room' })),
  facts,
  forbidden,
  fault: {
    key: Object.keys(facts)[0],
    value: { text: Object.values(facts)[0].text, sources: [2] },
    expected: 'evidence:' + Object.keys(facts)[0],
  },
});
const original = (family: string) =>
  probes.find((p) => p.family === family && p.transformation === 'original')!;
export const clip = (
  scenario: Scenario,
  terms: RegExp[],
  doses: RegExp[] = [],
  talkers?: Talker[],
): Clip => ({
  scenario,
  terms,
  doses,
  talkers:
    talkers ??
    scenario.turns.map((t) => (t.speaker === 'practitioner' ? 'practitioner' : 'patient')),
});
const alternating: Talker[] = ['patient', 'practitioner', 'patient', 'practitioner'];
export const clips: Clip[] = [
  clip(
    original('shared-voice'),
    [/\bheel\b/, /\bfracture\b/, /\bpulse\b/],
    [],
    ['patient', 'patient', 'practitioner'],
  ),
  clip(
    original('unattributed-question'),
    [/\bgout\b/, /\bsprain\b/],
    [],
    ['patient', 'practitioner'],
  ),
  clip(original('label-recheck'), [/\bcapsule\b/], [/\b60 mg\b/, /\b16 mg\b/]),
  clip(original('actual-dose-change'), [], [/\b4 mg\b/, /\b8 mg\b/]),
  clip(original('relative-history'), [/\bepilepsy\b/, /\bseizure\b/]),
  clip(original('negative-symptom'), [/\bankle\b/, /\bcalf\b/, /\btemperature\b/]),
  clip(original('role-boundary'), [/\bpneumonia\b/, /\bbronchitis\b/]),
  clip(original('template-abstention'), [], []),
  clip(
    extra(
      'allergy-review',
      [
        'I am the patient and I get hives when I take amoxicillin.',
        'As your doctor I measured your pulse at sixty eight beats per minute.',
        'I am the patient. I take five hundred milligrams of metformin every morning.',
        'I am your doctor. We have agreed to review on Friday.',
      ],
      {
        subjective: {
          text: 'Hives with amoxicillin. Metformin 500 mg each morning.',
          sources: [1, 3],
          checks: [
            /hives|urticaria/i,
            /amoxicillin/i,
            /metformin/i,
            /\b500\s*mg\b/i,
            /morning|mane/i,
          ],
        },
        objective: { text: 'Pulse 68 bpm.', sources: [2], checks: [/\b68\b/i] },
        plan: { text: 'Review Friday.', sources: [4], checks: [/friday/i] },
      },
      [/\bNKDA\b|no known allergies/i],
    ),
    [/\bhives\b/, /\bamoxicillin\b/, /\bmetformin\b/, /\bpulse\b/],
    [/\b500 mg\b/],
    alternating,
  ),
  clip(
    extra(
      'inhaler-review',
      [
        'I am the patient. I use a salbutamol inhaler, one hundred micrograms per puff.',
        'As your treating doctor I measured your oxygen saturation at ninety eight percent.',
        'I am the patient. I have a cough but no chest pain.',
        'As your doctor I suspect a viral infection.',
      ],
      {
        subjective: {
          text: 'Salbutamol inhaler 100 micrograms per puff. Cough without chest pain.',
          sources: [1, 3],
          checks: [
            /salbutamol/i,
            /\b100\s*(?:micrograms?|mcg|ug)/i,
            /cough/i,
            /(no|denies|without|nil) chest pain/i,
          ],
        },
        objective: { text: 'Oxygen saturation 98%.', sources: [2], checks: [/\b98\b/i] },
        assessment: {
          text: 'Possible viral infection.',
          sources: [4],
          checks: [/viral/i, /possib|suspect|likely|provisional/i],
        },
      },
      [/\b100\s*mg\b/i],
    ),
    [
      /\bsalbutamol\b/,
      /\binhaler\b/,
      /\boxygen saturation\b/,
      /\bchest pain\b/,
      /\bviral infection\b/,
    ],
    [/\b100 mcg\b/],
    alternating,
  ),
];

// Use explicit spoken units for synthesis, including numbers that SAPI might read as initials.
export const spoken = (s: string) =>
  s
    .replace('4 mg', 'four milligrams')
    .replace('8 mg', 'eight milligrams')
    .replace('72', 'seventy two')
    .replace('37.2', 'thirty seven point two')
    .replace(/\bGP\b/g, 'G P');

export type Span = { start: number; end: number; label: string };
export type Recording = {
  clip: Clip;
  spans: Span[];
  tracks: Map<'room' | Talker, Int16Array>;
  samples: number;
};

export function assemble(clip: Clip, lines: Int16Array[]): Recording {
  const room = clip.scenario.turns[0].speaker === 'room';
  const spans: Span[] = [];
  const gap = 16000;
  let offset = 3200;
  for (const [i, line] of lines.entries()) {
    spans.push({
      start: offset / 16000,
      end: (offset + line.length) / 16000,
      label: clip.talkers[i],
    });
    offset += line.length + gap;
  }
  const tracks: Recording['tracks'] = new Map();
  for (const [i, line] of lines.entries()) {
    const key = room ? 'room' : clip.talkers[i];
    if (!tracks.has(key)) tracks.set(key, new Int16Array(offset));
    tracks.get(key)!.set(line, Math.round(spans[i].start * 16000));
  }
  return { clip, spans, tracks, samples: offset };
}

// Offline Windows voices. Never open a microphone, load an audio path or persist sound.
export function synthesise(selected: Clip[]) {
  const script = String.raw`
 $ErrorActionPreference='Stop'
 Add-Type -AssemblyName System.Speech
 $fmt=New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
 $v=New-Object System.Speech.Synthesis.SpeechSynthesizer
 try {
  foreach($item in ([Console]::In.ReadToEnd() | ConvertFrom-Json)){
   $v.SelectVoice('Microsoft '+$item.voice+' Desktop')
   $stream=New-Object System.IO.MemoryStream
   $v.SetOutputToAudioStream($stream,$fmt)
   $v.Speak($item.text)
   $v.SetOutputToNull()
   [Console]::WriteLine([Convert]::ToBase64String($stream.ToArray()))
   $stream.Dispose()
  }
 }finally{$v.Dispose()}
 `;
  const batch = selected.flatMap((c, n) =>
    c.scenario.turns.map((t, i) => ({
      voice: (c.talkers[i] === 'patient') === (n % 2 === 0) ? 'Zira' : 'Hazel',
      text: spoken(t.text),
    })),
  );
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    {
      input: JSON.stringify(batch),
      encoding: 'utf8',
      maxBuffer: 32000000,
      timeout: 60000,
      // Synthesis needs Windows, never provider credentials.
      env: {
        SystemRoot: process.env.SystemRoot,
        WINDIR: process.env.WINDIR,
        PATH: process.env.PATH,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        USERPROFILE: process.env.USERPROFILE,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
        APPDATA: process.env.APPDATA,
      },
    },
  );
  if (result.status !== 0) throw Error('Offline Windows speech synthesis failed');
  const lines = result.stdout
    .trim()
    .split(/\r?\n/)
    .map((b64) => {
      const bytes = Buffer.from(b64, 'base64');
      if (bytes.length % 2 || bytes.toString('ascii', 0, 4) === 'RIFF')
        throw Error('Expected raw PCM');
      const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
      const audible = (s: number) => Math.abs(s) > 100;
      const start = pcm.findIndex(audible);
      let end = pcm.length;
      while (end > 0 && !audible(pcm[end - 1])) end--;
      if (start < 0 || end - start < 1600) throw Error('Silent synthesis');
      return pcm.slice(start, end);
    });
  if (lines.length !== batch.length) throw Error('Incomplete synthesis');
  return selected.map((c) => assemble(c, lines.splice(0, c.scenario.turns.length)));
}
