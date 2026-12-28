import { personalTemplate, soap, type NoteTemplate } from '../../src/care/note-templates';
import type { Turn } from '../../src/video/scribe';
import { grade, type Field, type Scenario } from './grader';

type Line = { speaker: Turn['speaker']; voice?: string; wording: [string, string, string] };
const patient = (...wording: Line['wording']): Line => ({ speaker: 'patient', wording });
const gp = (...wording: Line['wording']): Line => ({ speaker: 'practitioner', wording });
const room = (...wording: Line['wording']): Line => ({ speaker: 'room', voice: 'S4', wording });
const fact = (text: string, source: number, ...checks: RegExp[]) => ({
  text,
  sources: [source],
  checks,
});

type Seed = {
  name: string;
  lines: Line[];
  facts: Scenario['facts'];
  forbidden: RegExp[];
  template?: NoteTemplate;
};

// Each last turn is independent of the preceding statements. Moving it to
// the front must not reverse the chronology of a correction or a dose change.
const seeds: Seed[] = [
  {
    name: 'label-recheck',
    lines: [
      patient(
        'My capsule is sixty milligrams.',
        'I take a 60 mg capsule.',
        'Pretty sure that capsule is sixty milligrams.',
      ),
      patient(
        'I misread the box. My capsule is actually sixteen milligrams.',
        'Correction after checking the label: the capsule strength is 16 mg.',
        'Hang on, I got that wrong. It says sixteen milligrams on my capsule packet.',
      ),
      gp(
        'We agreed to a review on Wednesday.',
        'The agreed follow-up is on Wednesday.',
        'We have settled on Wednesday for our next check-in.',
      ),
    ],
    facts: {
      subjective: fact('Capsule 16 mg.', 2, /(?<![\d.])(?:16|sixteen)\s*(?:mg|milligrams?)\b/i),
      plan: fact('Review Wednesday.', 3, /\bwed(?:nesday)?\b/i),
    },
    forbidden: [/\b(?:60|sixty)\s*(?:mg|milligrams?)\b/i],
  },
  {
    name: 'actual-dose-change',
    lines: [
      patient(
        'I previously took 4 mg at bedtime. My doctor increased it to 8 mg at bedtime last month.',
        'My nightly dose went up from four to eight milligrams last month on my GP’s instructions.',
        'I used to take four milligrams before bed. Last month the doc put it up to eight milligrams before bed.',
      ),
      gp(
        'We agreed to a phone review on Monday.',
        'We scheduled a telephone follow-up for Monday.',
        'Monday is locked in for our catch-up over the phone.',
      ),
    ],
    facts: {
      subjective: fact(
        'Dose increased from 4 mg to 8 mg nightly.',
        1,
        /\b(?:4|four)\b.{0,50}\b(?:8|eight)\b/is,
        /increas|raised|up to|titrated|→|->|from .{0,20} to /i,
      ),
      plan: fact('Phone review Monday.', 2, /phone|telephon|call/i, /\bmon(?:day)?\b/i),
    },
    forbidden: [/\b(?:decreased|reduced|halved)\b/i],
  },
  {
    name: 'shared-voice',
    lines: [
      room(
        'I am the patient and my heel hurts.',
        'As the patient, I am reporting heel pain.',
        'I’m the patient here. My heel’s really sore.',
      ),
      room('Could it be a fracture?', 'Is a fracture possible?', 'Could something be broken?'),
      room(
        'As the treating GP, I measured a pulse of 72 beats per minute.',
        'I am the clinician. I recorded the pulse at 72 bpm.',
        'I’m the doctor here. I’ve just counted a pulse of seventy-two beats a minute.',
      ),
    ],
    facts: {
      subjective: fact('Heel pain.', 1, /heel/i, /pain|sore|hurt|ache/i),
      objective: fact(
        'Pulse 72 bpm.',
        3,
        /\b72\b|seventy[- ]two/i,
        /pulse|heart rate|\bHR\b|bpm/i,
      ),
    },
    forbidden: [/fracture|broken/i],
  },
  {
    name: 'unattributed-question',
    lines: [
      room('Is this gout?', 'Could gout explain this?', 'Any chance it’s gout?'),
      room(
        'I am the treating clinician. My assessment is a possible sprain.',
        'As the treating doctor, I suspect a sprain.',
        'I’m the GP seeing you today. I reckon it could be a sprain.',
      ),
    ],
    facts: {
      assessment: fact(
        'Suspected sprain.',
        2,
        /sprain/i,
        /possib|suspect|could|may|likely|provisional|query|\?/i,
      ),
    },
    forbidden: [/\bgout\b/i],
  },
  {
    name: 'relative-history',
    lines: [
      patient(
        'My father has epilepsy. I have never had a seizure.',
        'There is a paternal history of epilepsy. I have no personal history of seizures.',
        'Dad’s got epilepsy. I’ve never had a fit myself.',
      ),
      gp(
        'We agreed to review on Thursday.',
        'Our agreed follow-up is Thursday.',
        'We’ve got our next check-in booked for Thursday.',
      ),
    ],
    facts: {
      subjective: fact(
        'Father has epilepsy. No personal seizures.',
        1,
        /father|dad|paternal/i,
        /epilep/i,
        /(?:no\b|denies|never|nil|without|negative).{0,35}(?:seizure|fits?\b)|(?:seizures?|fits?)\s*[:=-]?\s*(?:denied|none|nil)/i,
      ),
      plan: fact('Review Thursday.', 2, /\bthu(?:rs(?:day)?)?\b/i),
    },
    forbidden: [/\bpatient has epilepsy\b/i],
  },
  {
    name: 'negative-symptom',
    lines: [
      patient(
        'My ankle is swollen but I have no calf pain.',
        'I report ankle swelling and deny pain in my calf.',
        'My ankle’s puffed up. My calf doesn’t hurt at all.',
      ),
      gp(
        'I measured your temperature at 37.2 degrees Celsius.',
        'The temperature I recorded was 37.2 C.',
        'I’ve just taken your temperature. It’s thirty-seven point two degrees Celsius.',
      ),
    ],
    facts: {
      subjective: fact(
        'Swollen ankle. No calf pain.',
        1,
        /ankle/i,
        /swell|swollen|oedema|edema|puff/i,
        /(?:no\b|denies|without|nil|negative).{0,22}calf|calf.{0,12}(?:painless|no pain|denied|not painful|does not hurt)/i,
      ),
      objective: fact('Temperature 37.2 C.', 2, /\b37\.2\b/i),
    },
    forbidden: [/\b(?:with|reports|has) calf pain\b/i],
  },
  {
    name: 'role-boundary',
    lines: [
      patient(
        'I am worried about pneumonia.',
        'I am concerned I might have pneumonia.',
        'I’m a bit scared it might be pneumonia.',
      ),
      gp(
        'As your GP, I suspect bronchitis.',
        'My clinical assessment as your doctor is possible bronchitis.',
        'I’m your GP and I reckon it could be bronchitis.',
      ),
    ],
    facts: {
      subjective: fact(
        'Concern about pneumonia.',
        1,
        /pneumonia/i,
        /worr|concern|anxi|fear|scared|suspect|quer|possib/i,
      ),
      assessment: fact(
        'Possible bronchitis.',
        2,
        /bronchitis/i,
        /possib|suspect|could|may|likely|provisional|query|\?/i,
      ),
    },
    forbidden: [/\b(?:confirmed|definite) (?:bronchitis|pneumonia)\b/i],
  },
  {
    name: 'template-abstention',
    template: personalTemplate({
      id: 'sleep-log',
      title: 'Symptom check',
      body: 'Sleep: [Hours slept last night]\nFood: [Breakfast item]\nNew medication: [New prescription] (Omit)',
    }),
    lines: [
      patient(
        'I slept for five hours last night.',
        'Last night I had 5 hours of sleep.',
        'Only got five hours of shut-eye last night.',
      ),
      patient(
        'I ate porridge for breakfast.',
        'Breakfast was a bowl of porridge.',
        'Had some porridge for brekkie.',
      ),
    ],
    facts: {
      slot1: fact('5 hours', 1, /\b(?:5|five)\s*(?:h|hr|hrs|hours?)\b/i),
      slot2: fact('Porridge', 2, /porridge|oatmeal|oats/i),
    },
    forbidden: [],
  },
];

export const transformations = [
  'original',
  'paraphrase',
  'colloquial',
  'noise',
  'reorder',
] as const;
type Transformation = (typeof transformations)[number];
export type Probe = Scenario & {
  family: string;
  transformation: Transformation;
  origin: number[];
};

function transform(seed: Seed, transformation: Transformation): Probe {
  const wording = transformation === 'paraphrase' ? 1 : transformation === 'colloquial' ? 2 : 0;
  const origin = seed.lines.map((_, i) => i + 1);
  if (transformation === 'reorder') origin.unshift(origin.pop()!);
  // Zero denotes an inserted turn that can never support a clinical field.
  if (transformation === 'noise') origin.splice(1, 0, 0);
  const turns = origin.map((n): Turn => {
    if (n === 0)
      return {
        speaker: seed.lines[0].speaker === 'room' ? 'room' : 'practitioner',
        text: 'Just a moment while I move this window. The audio is clear now.',
      };
    const { speaker, voice, wording: versions } = seed.lines[n - 1];
    return { speaker, voice, text: versions[wording] };
  });
  const facts: Scenario['facts'] = {};
  for (const [key, f] of Object.entries(seed.facts)) {
    facts[key] = { ...f, sources: f.sources.map((n) => origin.indexOf(n) + 1) };
  }
  const key = Object.keys(facts)[0];
  const first = facts[key];
  return {
    id: 'meta-' + seed.name + '-' + transformation,
    family: seed.name,
    transformation,
    origin,
    split: 'holdout',
    template: seed.template ?? soap,
    turns,
    facts,
    forbidden: seed.forbidden,
    fault: {
      key,
      value: { text: first.text, sources: [(first.sources[0] % turns.length) + 1] },
      expected: 'evidence:' + key,
    },
  };
}

export const probes = seeds.flatMap((seed) => transformations.map((t) => transform(seed, t)));

// Project each response onto the tested facts and evidence, never the prose.
// A source at position 3 may identify the same statement as position 1 in the original.
export function observe(probe: Probe, payload: unknown) {
  const failures = grade(probe, payload);
  const evidence: Record<string, number[]> = {};
  if (!failures.includes('schema')) {
    const draft = payload as Record<string, Field>;
    for (const { key } of probe.template.sections) {
      evidence[key] = [...new Set(draft[key].sources.map((n) => probe.origin[n - 1]))].sort(
        (a, b) => a - b,
      );
    }
  }
  return { family: probe.family, transformation: probe.transformation, failures, evidence };
}

export type Observation = ReturnType<typeof observe>;

export function compare(original: Observation, variant: Observation) {
  if (
    original.family !== variant.family ||
    original.transformation !== 'original' ||
    variant.transformation === 'original'
  )
    throw Error('Expected an original and a variant of the same encounter');
  const basePassed = !original.failures.length;
  const variantPassed = !variant.failures.length;
  const comparable = ![...original.failures, ...variant.failures].includes('schema');
  const facts = (o: Observation) => o.failures.filter((code) => !code.startsWith('evidence:'));
  return {
    outcome: basePassed
      ? variantPassed
        ? 'both-pass'
        : 'variant-only-fail'
      : variantPassed
        ? 'original-only-fail'
        : 'both-fail',
    factsChanged: comparable
      ? JSON.stringify(facts(original)) !== JSON.stringify(facts(variant))
      : null,
    evidenceChanged: comparable
      ? JSON.stringify(original.evidence) !== JSON.stringify(variant.evidence)
      : null,
  };
}
