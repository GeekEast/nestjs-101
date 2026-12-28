import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemble, clips, spoken } from './speech-cases';
import { tokens, edits, diarization, speechMetrics, scoreSpeechDraft } from './speech-metrics';
import { timedSegments, onCapacity, OakBusy } from './speech-stream';
import { control } from './grader';
import { summary } from './run-speech';

test('rollups use token totals, separate paired failures and skip DER on isolated tracks', () => {
  const clip = clips[2];
  const rec = assemble(
    clip,
    clip.talkers.map(() => new Int16Array(16000)),
  );
  const result = {
    ms: 10,
    flags: [] as string[],
    tokens: { input: 1, output: 2, cached: 0, write: 0, long: 0 },
  };
  const failure = { ...result, flags: ['schema'] };
  const trial = {
    ...speechMetrics(rec, []),
    id: clip.scenario.id,
    model: 'offline',
    recognitionMs: 1,
    round: 1,
    control: result,
    audio: failure,
  };
  const short = { ...trial, wer: { errors: 1, reference: 2 } };
  const long = {
    ...trial,
    round: 2,
    wer: { errors: 0, reference: 8 },
    control: failure,
    audio: result,
  };
  const report = summary([short, long]);
  assert.equal(report.wer, 0.1);
  assert.equal(report.der, null);
  assert.equal(report.streamSeconds, (rec.samples / 16000) * 4);
  assert.deepEqual(report.paired, { both: 0, controlOnly: 1, audioOnly: 1, neither: 0 });
});

test('retry only a rejected connection and cap the wait', async () => {
  const delays: number[] = [];
  const wait = async (ms: number) => {
    delays.push(ms);
  };
  let attempts = 0;
  const result = await onCapacity(async () => {
    if (!attempts++) throw new OakBusy();
    return 'ok';
  }, wait);
  assert.equal(result, 'ok');
  assert.deepEqual(delays, [6000]);
  await assert.rejects(
    onCapacity(async () => {
      throw Error('invalid payload');
    }, wait),
    /invalid payload/,
  );
  await assert.rejects(
    onCapacity(async () => {
      throw new OakBusy();
    }, wait),
    OakBusy,
  );
  assert.deepEqual(delays, [6000, 6000, 12000]);
});

test('normalisation equates spoken units, not strengths or dose scales', () => {
  assert.deepEqual(
    tokens('Five hundred milligrams. 37.2 degrees Celsius.'),
    tokens('500mg, thirty seven point two °C.'),
  );
  assert.notDeepEqual(tokens('Sixteen milligrams'), tokens('60 mg'));
  assert.notDeepEqual(tokens('100 mg'), tokens('one hundred micrograms'));
  assert.deepEqual(edits(['a', 'b', 'c'], ['a', 'z', 'c', 'd']), { errors: 2, reference: 3 });
  assert.deepEqual(edits(['a', 'b'], []), { errors: 2, reference: 2 });
});

test('speaker matching ignores label permutations and penalises collapse, gaps and silence', () => {
  const ref = [
    { start: 0, end: 1, label: 'a' },
    { start: 2, end: 3, label: 'b' },
  ];
  const words = [
    { ...ref[0], label: 'S2' },
    { ...ref[1], label: 'S1' },
  ];
  const clean = { reference: 200, miss: 0, alarm: 0, confusion: 0 };
  assert.deepEqual(diarization(ref, words, 3), clean);
  assert.deepEqual(diarization(ref, words, 3, 0.25), { ...clean, reference: 100 });
  assert.deepEqual(diarization(ref, [{ start: 0, end: 3, label: 'S1' }], 3), {
    ...clean,
    confusion: 100,
    alarm: 100,
  });
  assert.deepEqual(diarization(ref, [words[0]], 3), { ...clean, miss: 100 });
  assert.deepEqual(diarization(ref, [{ ...words[0], label: 'unknown' }, words[1]], 3), {
    ...clean,
    confusion: 100,
  });
});

test('split finals map to the same reference turn without changing the generated input', () => {
  const rec = assemble(
    clips[0],
    clips[0].talkers.map(() => new Int16Array(16000)),
  );
  const rows = [0, 0, 1, 2].map((n) => ({
    turn: rec.clip.scenario.turns[n],
    words: [rec.spans[n]],
  }));
  const ok = control(rec.clip.scenario);
  ok.subjective.sources = [1, 2];
  ok.objective.sources = [4];
  assert.deepEqual(scoreSpeechDraft(rec, rows, ok), []);
  ok.subjective.sources = [3];
  assert.deepEqual(scoreSpeechDraft(rec, rows, ok), ['evidence:subjective']);
  ok.subjective.sources = [5];
  assert.deepEqual(scoreSpeechDraft(rec, rows, ok), ['schema']);
});

test('word timing follows the application segment and voice boundaries', () => {
  const row = (speaker: string, start: number) => ({
    type: 'word',
    alternatives: [{ speaker, content: 'Hello' }],
    start_time: start,
    end_time: start + 0.1,
  });
  const rows = timedSegments('room', 2, [row('S1', 0), row('S2', 1)]);
  assert.deepEqual(
    rows.map((r) => [r.turn.voice, r.words[0].start]),
    [
      ['2-S1', 0],
      ['2-S2', 1],
    ],
  );
  assert.throws(() => timedSegments('room', 1, [row('S1', NaN)]));
});

for (const clip of clips)
  test('speech reference and targets: ' + clip.scenario.id, () => {
    const rec = assemble(
      clip,
      clip.talkers.map(() => new Int16Array(16000)),
    );
    assert.equal(clip.talkers.length, clip.scenario.turns.length);
    const rows = clip.scenario.turns.map((t, i) => ({
      turn: { ...t, text: spoken(t.text) },
      words: [rec.spans[i]],
    }));
    const metrics = speechMetrics(rec, rows);
    assert.equal(metrics.wer.errors, 0);
    assert.deepEqual(metrics.termMisses, []);
    assert.deepEqual(metrics.doseMisses, []);
    assert.deepEqual(scoreSpeechDraft(rec, rows, control(clip.scenario)), []);
    assert.ok(scoreSpeechDraft(rec, rows, control(clip.scenario, true)).length);
  });
