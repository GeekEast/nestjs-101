import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { reviewedTurns } from '../src/care/transcript-review';
import { soap, noteRequest, reviewDraft } from '../src/care/note-templates';
import { appendFinal, type Turn } from '../src/video/scribe';
import type { Speech } from '../src/video/speech-link';

const captured: Turn[] = [
  { speaker: 'room', voice: '1-S1', text: 'Check the microphone.' },
  { speaker: 'room', voice: '1-S1', text: 'I take 60 mg.' },
  { speaker: 'room', voice: '1-S1', text: 'New speech.' },
];
test('[VID-003] a correction keeps the original evidence private and never relabels the microphone', () => {
  const turns = reviewedTurns(captured, 17, {
    start: 17,
    count: 2,
    changes: [
      { index: 0, exclude: true },
      { index: 1, text: 'I take 16 mg.', role: 'patient' },
    ],
  });
  const body = noteRequest(soap, turns);
  assert.deepEqual(JSON.parse(body.input), [
    {
      turn: 1,
      microphone: 'room',
      voice: '1-S1',
      reviewedRole: 'patient',
      text: 'I take 16 mg.',
    },
  ]);
  assert.doesNotMatch(JSON.stringify(body), /60 mg|New speech|Check the microphone/);
  assert.equal(captured[1].text, 'I take 60 mg.');
  const draft = reviewDraft(
    soap,
    turns,
    Object.fromEntries(
      soap.sections.map(({ key }, i) => [
        key,
        i ? { text: '', sources: [] } : { text: '16 mg', sources: [1] },
      ]),
    ),
  );
  assert.deepEqual(draft[0].sources, [
    {
      ...captured[1],
      text: 'I take 16 mg.',
      originalText: 'I take 60 mg.',
      reviewedRole: 'patient',
    },
  ]);
});
test('no unresolved snapshot, empty selection, duplicate, or out-of-range edit reaches the provider', () => {
  const range = { start: 17, count: 1, changes: [] };
  for (const offset of [undefined, 18, 12])
    assert.throws(() => reviewedTurns(captured, offset, range), ConflictException);
  for (const changes of [
    [{ index: 1 }],
    [{ index: 0, exclude: true }],
    [{ index: 0, text: ' ' }],
    [{ index: 0, exclude: true, role: 'patient' as const }],
    [{ index: 0 }, { index: 0 }],
  ]) {
    assert.throws(
      () => reviewedTurns(captured, 17, { ...range, changes }),
      BadRequestException,
    );
  }
  assert.deepEqual(reviewedTurns(captured, 16, range), [captured[1]]);
  assert.equal(reviewedTurns(captured, undefined), captured);
});
test('[VID-004] sliding the bounded window cannot redirect an old correction onto another statement', () => {
  const s: Speech = { turns: [], partial: {}, transcriptOffset: 0, status: 'listening' };
  for (let i = 0; i < 241; i++) appendFinal(s, { speaker: 'patient', text: String(i) });
  assert.equal(s.turns.length, 240);
  assert.equal(s.transcriptOffset, 1);
  assert.equal(s.turns[0].text, '1');
  assert.throws(
    () =>
      reviewedTurns(s.turns, s.transcriptOffset, {
        start: 0,
        count: 240,
        changes: [{ index: 0, text: 'wrong turn' }],
      }),
    ConflictException,
  );
});
