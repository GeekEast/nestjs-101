import {
  fillTemplate,
  personalTemplate,
  reviewDraft,
  soap,
  type NoteTemplate,
} from './note-templates';
import type { Turn } from '../video/scribe';

export const library = [
  {
    id: soap.id,
    title: 'SOAP',
    body: soap.sections.map((s) => '# ' + s.heading + '\n[' + s.instruction + ']').join('\n\n'),
  },
  {
    id: 'general-v1',
    title: 'General consultation',
    body: `# Reason for visit
[Main concern] (How: Use one sentence.)

# History
[Reported symptoms and duration]
- Medicines: [Current medications] (Omit)

# Findings
[Explicitly observed findings]

# Plan
[Agreed actions] (How: Use bullets.)`,
  },
  {
    id: 'follow-up-v1',
    title: 'Follow-up consultation',
    body: `# Progress
[Changes since the last visit]

# Next steps
[Agreed actions] (How: Use bullets.)
[Agreed review timing] (Blank)`,
  },
  {
    id: 'mental-health-v1',
    title: 'Mental health review',
    body: `# Current concerns
[Reported mood and daily functioning]
Sleep: [Reported sleep changes] (Omit)

# Safety
[Explicit risk discussion and agreed safety measures] (Not documented)

# Follow-up
[Agreed next steps]`,
  },
  {
    id: 'psychology-v1',
    title: 'Psychology session',
    body: `# Since last session
[Progress with the previous goal]

# Session focus
[Topics discussed] (How: Use bullets.)

# Intervention
[Strategies practised during this visit] (Omit)

# Safety
[Explicitly discussed risk] (Not documented)

# Between visits
[Agreed home practice]
[Next session timing] (Blank)`,
  },
];
export const systemTemplates = [soap, ...library.slice(1).map(personalTemplate)];

// Fixed evidence for an isolated rehearsal. Never accept a real transcript here.
export const scenarios = ['follow-up', 'brief', 'therapy'] as const;
const samples = {
  'follow-up': [
    [
      /sleep|progress|changes?|symptoms?|concern|history|subjective/i,
      'Sleep has improved from four to six hours.',
    ],
    [/plan|actions?|next steps|agreed home/i, 'Continue the sleep diary.'],
    [/timing|review|when|date|appointment|follow.up/i, 'Review in two weeks.'],
  ],
  brief: [
    [/concern|symptoms?|sleep|history|subjective/i, 'Sleep has been interrupted this week.'],
  ],
  therapy: [
    [/progress|goal|mood|concern|subjective/i, 'Keeping a daily routine has been easier.'],
    [/topics?|focus|discussed during/i, 'We discussed work schedules and evening routines.'],
    [/strategies|intervention|practised/i, 'We practised a grounding exercise.'],
    [/plan|actions?|next steps|home practice/i, 'Keep a brief journal until the next visit.'],
  ],
} satisfies Record<(typeof scenarios)[number], [RegExp, string][]>;
export function rehearse(template: NoteTemplate, scenario: (typeof scenarios)[number]) {
  const sample = samples[scenario];
  const turns: Turn[] = sample.map(([, text]) => ({ text, speaker: 'room' }));
  const payload = Object.fromEntries(
    template.sections.map(({ key, instruction, how }) => {
      const index = sample.findIndex(([pattern]) => pattern.test(instruction));
      const style = how ?? template.globalInstructions ?? '';
      const bullet = /\bbullets?\b/i.test(style) && !/\b(no|avoid|without|not)\b/i.test(style);
      return [
        key,
        index < 0
          ? { text: '', sources: [] }
          : { text: (bullet ? '- ' : '') + turns[index].text, sources: [index + 1] },
      ];
    }),
  );
  const fields = reviewDraft(template, turns, payload);
  return {
    content: fillTemplate(template, fields),
    transcript: turns.map((t) => t.text),
    missingCount: fields.filter((f) => !f.sources.length).length,
  };
}
