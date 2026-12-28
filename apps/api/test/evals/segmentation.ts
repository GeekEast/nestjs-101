import { noteRequest, type NoteTemplate } from '../../src/care/note-templates';
import { Boundary } from '../../src/video/oak';
import type { TimedTurn } from './speech-stream';

// Derive cuts from the same frames sent to Oak. No reference spans or role labels.
export function cuts(pcm: Int16Array, detector: Pick<Boundary, 'next'> = new Boundary()) {
  const times: number[] = [];
  for (let i = 0; i < pcm.length; i += 320) {
    const frame = pcm.subarray(i, i + 320);
    if (detector.next(frame)) times.push((i + frame.length) / 16000);
  }
  return times;
}

export function groupRows(
  rows: TimedTurn[],
  boundaries: number[],
  maxGap = 0.65,
  allow?: (group: TimedTurn[], row: TimedTurn) => boolean,
) {
  const groups: TimedTurn[][] = [];
  for (const row of rows) {
    const group = groups.at(-1);
    const prev = group?.at(-1);
    const first = group?.[0].words[0]?.start;
    const end = prev?.words.at(-1)?.end;
    const start = row.words[0]?.start;
    const last = row.words.at(-1)?.end;
    if (
      group &&
      prev &&
      first !== undefined &&
      end !== undefined &&
      start !== undefined &&
      last !== undefined &&
      row.turn.speaker === 'room' &&
      prev.turn.speaker === 'room' &&
      row.turn.voice === prev.turn.voice &&
      /^\d+-S\d{1,3}$/.test(row.turn.voice ?? '') &&
      start >= end - 0.05 &&
      start - end < maxGap &&
      (!allow || allow(group, row)) &&
      last - first <= 12 &&
      !boundaries.some((t) => t > first && t <= last) &&
      !prev.turn.text.endsWith('?') &&
      !row.turn.text.endsWith('?') &&
      !/^(i am (the |your )?(doctor|patient)|as (the |your )?(treating )?(doctor|gp))\b/i.test(
        row.turn.text,
      ) &&
      group.reduce((n, r) => n + r.turn.text.length + 1, 0) + row.turn.text.length <= 900
    )
      group.push(row);
    else groups.push([row]);
  }
  return groups;
}

export function variants(template: NoteTemplate, rows: TimedTurn[], pcm?: Int16Array) {
  const raw = {
    rows,
    request: noteRequest(
      template,
      rows.map((r) => r.turn),
    ),
  };
  if (!pcm) return { A: raw, B: raw, C: raw };
  const groups = groupRows(rows, cuts(pcm));
  const merged = groups.map((group) => ({
    turn: { ...group[0].turn, text: group.map((r) => r.turn.text).join(' ') },
    words: group.flatMap((r) => r.words),
  }));
  return {
    A: raw,
    B: {
      rows: merged,
      request: noteRequest(
        template,
        merged.map((r) => r.turn),
      ),
    },
    C: { rows, request: groupedRequest(raw.request, groups) },
  };
}

export function groupedRequest(base: ReturnType<typeof noteRequest>, groups: TimedTurn[][]) {
  const ids = groups.flatMap((group, i) => group.map(() => i + 1));
  const input = JSON.parse(base.input);
  const transcript: object[] = Array.isArray(input) ? input : input.transcript;
  if (transcript.length !== ids.length) throw Error('Transcript mismatch');
  transcript.forEach((item, i) => Object.assign(item, { utterance: ids[i] }));
  const instructions = base.instructions.split('\n');
  const line = instructions.findIndex((s) => s.startsWith('One shared room microphone.'));
  if (line < 0) throw Error('Missing room policy');
  instructions[line] =
    'One shared room microphone. Each utterance groups possible fragments of one uninterrupted statement. Read its fragments together. Include a role-dependent statement only when words within that utterance explicitly establish the role. Never infer identity from grouping, order or voice numbers. Never carry a role between utterances. Exclude unattributed questions from text and sources. Cite original turn numbers for both explicit role and fact, never utterance IDs. Leave unsupported sections empty.';
  const request = {
    ...base,
    input: JSON.stringify(input),
    instructions: instructions.join('\n'),
  };
  if (Buffer.byteLength(request.input) > 96000) throw Error('Grouped input too large');
  return request;
}
