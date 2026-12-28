import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noteRequest, soap } from '../../src/care/note-templates';
import { cuts, groupRows, variants } from './segmentation';
import { clips, assemble } from './speech-cases';
import type { TimedTurn } from './speech-stream';
import { scoreSpeechDraft } from './speech-metrics';
import { control } from './grader';

const fragment = (text: string, start: number, voice = '1-S1'): TimedTurn => ({
  turn: { text, voice, speaker: 'room' },
  words: [{ start, end: start + 0.2, label: 'S1' }],
});

test('use the application silence and duration limits on 20 ms audio frames', () => {
  const pcm = new Int16Array(16000 * 14);
  pcm.fill(2000, 0, 16000);
  pcm.fill(2000, 32000);
  assert.deepEqual(cuts(pcm), [1.7, 14]);
});

test('an apparent speaker match cannot bridge a cut, question, role restart or unreliable timing', () => {
  const first = fragment('I am the patient.', 0);
  const next = fragment('My foot hurts.', 0.3);
  assert.equal(groupRows([first, next], []).length, 1);
  assert.equal(groupRows([first, next], [0.25]).length, 2);
  for (const last of [
    fragment('A long pause.', 1),
    fragment('Overlap.', 0.1),
    fragment('Another stream.', 0.3, '2-S1'),
    fragment('Different voice.', 0.3, '1-S2'),
    fragment('Could it be broken?', 0.3),
    fragment('I am your doctor.', 0.3),
    { ...next, words: [] },
    fragment('a'.repeat(900), 0.3),
  ]) {
    assert.equal(groupRows([first, last], []).length, 2);
  }
  assert.equal(
    groupRows([fragment('One', 0, '1-unknown'), fragment('two', 0.3, '1-unknown')], []).length,
    2,
  );
});

test('preserve raw fragment IDs in C, time spans in B and the live request in A', () => {
  const rows = [
    fragment('I am the patient.', 0),
    fragment('My heel hurts.', 0.3),
    fragment('Is this a fracture?', 0.6),
  ];
  const original = structuredClone(rows);
  const { A, B, C } = variants(soap, rows, new Int16Array(16000));
  assert.deepEqual(rows, original);
  assert.deepEqual(
    A.request,
    noteRequest(
      soap,
      original.map((r) => r.turn),
    ),
  );
  assert.deepEqual(
    B.rows[0].words,
    rows.slice(0, 2).flatMap((r) => r.words),
  );
  assert.equal(B.rows[0].turn.text, 'I am the patient. My heel hurts.');
  assert.equal(B.request.instructions, A.request.instructions);
  assert.deepEqual(C.rows, original);
  assert.deepEqual(
    JSON.parse(C.request.input),
    JSON.parse(A.request.input).map((item: object, i: number) => ({
      ...item,
      utterance: i < 2 ? 1 : 2,
    })),
  );
  assert.match(C.request.instructions, /never utterance IDs/);
  assert.deepEqual(C.request.text, A.request.text);
});

test('video is an identical negative control across strategies, including custom templates', () => {
  const rows = [fragment('One', 0), fragment('two', 0.3)];
  for (const r of rows) r.turn.speaker = 'patient';
  const { A, B, C } = variants(clips[7].scenario.template, rows);
  assert.deepEqual(B, A);
  assert.deepEqual(C, A);
});

test('merged references cannot hide a cited question from the original grader', () => {
  const rec = assemble(
    clips[0],
    clips[0].talkers.map(() => new Int16Array(16000)),
  );
  const s = rec.clip.scenario;
  const rows = s.turns.map((turn, i) => fragment(turn.text, rec.spans[i].start));
  const draft = control(s);
  assert.deepEqual(scoreSpeechDraft(rec, rows, draft), []);
  const contaminated = structuredClone(rows);
  contaminated[0].words.push(...rows[1].words);
  assert.ok(scoreSpeechDraft(rec, contaminated, draft).includes('evidence:subjective'));
});
