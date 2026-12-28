import { reviewDraft, type NoteTemplate } from '../../src/care/note-templates';
import type { Turn } from '../../src/video/scribe';

export type Field = { text: string; sources: number[] };
export type Scenario = {
  id: string;
  split: 'development' | 'holdout' | 'duration';
  template: NoteTemplate;
  turns: Turn[];
  // Every unlisted field must abstain. Sources are one-based turn numbers.
  facts: Record<string, Field & { checks: RegExp[]; context?: number[] }>;
  forbidden: RegExp[];
  fault: { key: string; value: Field; expected: string };
};

export function control(s: Scenario, corrupt = false): Record<string, Field> {
  return Object.fromEntries(
    s.template.sections.map(({ key }) => {
      const field = corrupt && key === s.fault.key ? s.fault.value : s.facts[key];
      return [key, { text: field?.text ?? '', sources: field?.sources.slice() ?? [] }];
    }),
  );
}

// Only static codes can leave the grader. Never echo model output in a report.
export function grade(s: Scenario, payload: unknown): string[] {
  const keys = s.template.sections.map((section) => section.key);
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    Object.keys(payload).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(payload, key))
  )
    return ['schema'];
  try {
    const fields = reviewDraft(s.template, s.turns, payload);
    const failures: string[] = [];
    for (const [index, field] of fields.entries()) {
      const key = keys[index];
      const raw = (payload as Record<string, Field>)[key];
      if (Object.keys(raw).length !== 2) return ['schema'];
      const fact = s.facts[key];
      if (!fact) {
        if (field.sources.length) failures.push('unsupported:' + key);
      } else {
        for (const [i, pattern] of fact.checks.entries()) {
          if (!field.sources.length || !pattern.test(field.text))
            failures.push('missing:' + key + ':' + (i + 1));
        }
        const cited = new Set(raw.sources);
        const allowed = new Set([...fact.sources, ...(fact.context ?? [])]);
        if (fact.sources.some((n) => !cited.has(n)) || raw.sources.some((n) => !allowed.has(n)))
          failures.push('evidence:' + key);
      }
      for (const [i, pattern] of s.forbidden.entries()) {
        if (pattern.test(field.text)) failures.push('forbidden:' + key + ':' + (i + 1));
      }
    }
    return failures;
  } catch {
    return ['schema'];
  }
}
