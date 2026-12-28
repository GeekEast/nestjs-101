import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemble, clips } from './speech-cases';
import { cuts } from './segmentation';
import { control, grade } from './grader';
import { origin, scoreSpeechDraft } from './speech-metrics';
import type { TimedTurn } from './speech-stream';
import { prepare, TrialBoundary } from './vad';
import { rapid, interruption, retime, noisy } from './vad-cases';

const rec = assemble(
  rapid,
  rapid.talkers.map(() => new Int16Array(16000).fill(1500)),
);
const fragment = (text: string, start: number, voice = '1-S1'): TimedTurn => ({
  turn: { speaker: 'room', text, voice },
  words: [{ start, end: start + 0.06, label: 'S1' }],
});

test('match the application boundary at 700 ms and change only the quiet window', () => {
  const pcm = new Int16Array(16000 * 16);
  pcm.fill(400, 0, 16000);
  pcm.fill(400, 48000);
  assert.deepEqual(cuts(pcm), cuts(pcm, new TrialBoundary(700)));
  assert.deepEqual(cuts(pcm, new TrialBoundary(1000)), [2, 15]);
  assert.deepEqual(cuts(pcm, new TrialBoundary(1500)), [2.5, 15]);
});

test('F joins explicit introductions to continuations but separates completed claims and questions', () => {
  const intro = fragment('I am the patient.', 0.25);
  const claim = fragment('My wrist hurts.', 1.4);
  const other = fragment('I take warfarin.', 1.7);
  const F = prepare(rec, [intro, claim, other], 'F');
  assert.equal(F.groups, 2);
  assert.deepEqual(
    JSON.parse(F.request.input).map((x: { utterance: number }) => x.utterance),
    [1, 1, 2],
  );
  assert.equal(prepare(rec, [intro, claim, other], 'D').groups, 2);
  assert.equal(prepare(rec, [intro, claim, other], 'E').groups, 1);
  for (const row of [
    fragment('Is it broken?', 0.5),
    fragment('I am the doctor.', 0.5),
    fragment('My wrist hurts.', 0.5, '1-S2'),
    fragment('I have a question.', 0.5, '2-S1'),
    fragment('My wrist hurts.', 2.1),
  ])
    assert.equal(prepare(rec, [intro, row], 'F').groups, 2);
});

test('semantic decisions do not consult reference speakers, times or expected facts', () => {
  const rows = [fragment('I am your doctor.', 0.22), fragment('We agreed to review.', 1.2)];
  const alternate = structuredClone(rec);
  alternate.spans = [];
  alternate.clip.scenario.facts = {};
  assert.deepEqual(prepare(rec, rows, 'F').request, prepare(alternate, rows, 'F').request);
});

test('counterexamples detect wrong citations and prohibited facts even with valid schema', () => {
  for (const { scenario: s } of [rapid, interruption]) {
    assert.deepEqual(grade(s, control(s)), []);
    assert.ok(grade(s, control(s, true)).includes(s.fault.expected));
    const wrong = control(s);
    const key = Object.keys(s.facts)[0];
    wrong[key].text += s.id === 'overlap' ? ' Pneumonia.' : ' Warfarin.';
    assert.ok(grade(s, wrong).includes('forbidden:' + key + ':1'));
  }
});

test('rapid speaker switches use exact time before tolerance and overlap cannot support attribution', () => {
  const fast = retime(rec, 0.12);
  assert.deepEqual(origin(fast, fragment('other', 1.33)), [2]);
  const overlap = retime(rec, -0.4);
  assert.equal(overlap.tracks.get('room')![16000], 1500);
  assert.deepEqual(origin(overlap, fragment('ambiguous', 1)), [0]);
  const rows = rec.clip.scenario.turns.map((t, i) => fragment(t.text, overlap.spans[i].start));
  rows[0].words.push(...fragment('ambiguous', 1).words);
  assert.deepEqual(scoreSpeechDraft(overlap, rows, control(rec.clip.scenario)), [
    'unaligned:subjective',
  ]);
  assert.equal(rec.spans[1].start, 2.2);
});

test('noise is deterministic and preserves source timing and input samples', () => {
  const x = noisy(rec);
  assert.deepEqual(x.tracks, noisy(rec).tracks);
  assert.notDeepEqual(x.tracks, rec.tracks);
  assert.deepEqual(x.spans, rec.spans);
  assert.equal(rec.tracks.get('room')![0], 0);
});

test('independent video tracks retain identical requests across D, E and F', () => {
  const video = assemble(
    clips[2],
    clips[2].talkers.map(() => new Int16Array(16000)),
  );
  const rows = [fragment('A statement.', 0.25)];
  rows[0].turn.speaker = 'patient';
  assert.deepEqual(prepare(video, rows, 'D'), prepare(video, rows, 'E'));
  assert.deepEqual(prepare(video, rows, 'D'), prepare(video, rows, 'F'));
});
