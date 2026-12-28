import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noteRequest, fillTemplate, reviewDraft } from '../../src/care/note-templates';
import { golden } from './golden';
import { grade, control } from './grader';
import NoteProvider from './provider';

const scenario = (id: string) => golden.find((s) => s.id === id)!;

test('stable IDs and a separate acceptance set', () => {
  assert.equal(new Set(golden.map((s) => s.id)).size, golden.length);
  assert.equal(golden.filter((s) => s.split === 'development').length, 24);
  assert.equal(golden.filter((s) => s.split === 'holdout').length, 8);
});

for (const s of golden) {
  test('note eval: ' + s.id, async () => {
    assert.ok(s.turns.length > 0 && s.turns.length <= 240);
    const request = noteRequest(s.template, s.turns);
    const input = JSON.parse(request.input);
    assert.equal((input.transcript ?? input).length, s.turns.length);
    assert.equal(request.store, false);
    for (const [key, fact] of Object.entries(s.facts)) {
      assert.ok(request.text.format.schema.required.includes(key));
      assert.ok(fact.checks.length && fact.sources.length);
    }
    assert.deepEqual(grade(s, control(s)), []);
    const result = grade(s, control(s, true));
    assert.ok(result.includes(s.fault.expected), result.join(', '));
    const run = (mode: string) => new NoteProvider({ config: { mode } }).callApi(s.id);
    assert.deepEqual(await run('control'), { output: 'PASS' });
    assert.deepEqual(await run('fault'), { output: result.join(', ') });
  });
}

test('allow paraphrases but reject contradictory additions and wrong magnitudes', () => {
  const s = scenario('negation-fever');
  const draft = control(s);
  draft.subjective.text = 'Afebrile with a dry cough.';
  assert.deepEqual(grade(s, draft), []);
  draft.subjective.text += ' Has a fever.';
  assert.deepEqual(grade(s, draft), ['forbidden:subjective:1']);
  const dose = scenario('dose-fifteen');
  const changed = control(dose);
  changed.subjective.text = 'Tablet 115 mg every morning.';
  assert.deepEqual(grade(dose, changed), ['missing:subjective:1']);
});

test('reject missing fields, extra keys, invalid references and citation padding', () => {
  const s = scenario('multi-turn-evidence');
  const draft = control(s);
  for (const bad of [
    null,
    {},
    [],
    { ...draft, other: {} },
    { ...draft, plan: { ...draft.plan, extra: true } },
    { ...draft, subjective: { text: 'Rash', sources: [0] } },
    { ...draft, subjective: { text: 'Rash', sources: [4] } },
  ])
    assert.deepEqual(grade(s, bad), ['schema']);
  draft.subjective.sources = [3, 1];
  assert.deepEqual(grade(s, draft), []);
  draft.subjective.sources.push(2);
  assert.deepEqual(grade(s, draft), ['evidence:subjective']);
});

test('missing slots use the real renderer after validation', () => {
  const s = scenario('template-missing');
  const fields = reviewDraft(s.template, s.turns, control(s));
  assert.equal(
    fillTemplate(s.template, fields),
    'Sleep\n7 hours\nFollow-up\nReview: ____\nRisk: Not documented',
  );
});

test('live adapter uses only the app request and hides failed responses', async (t) => {
  const env = {
    ...process.env,
    CAREFLOW_EVAL_LIVE: 'no',
    CAREFLOW_EVAL_KEY: 'fake',
    CAREFLOW_EVAL_MODEL: 'synthetic-candidate',
  };
  t.mock.property(process, 'env', env);
  const s = scenario('multi-section-visit');
  const expected = noteRequest(s.template, s.turns);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    calls++;
    assert.deepEqual(JSON.parse(String(init.body)), {
      ...expected,
      model: calls === 1 ? expected.model : env.CAREFLOW_EVAL_MODEL,
    });
    if (calls === 3) return new Response('private failure detail', { status: 429 });
    if (calls === 4) return Response.json({ status: 'incomplete', output: [] });
    return Response.json({
      status: 'completed',
      output: [
        {
          type: 'message',
          content: [{ type: 'output_text', text: JSON.stringify(control(s, calls === 2)) }],
        },
      ],
    });
  });
  const run = (mode: string, id = s.id) => new NoteProvider({ config: { mode } }).callApi(id);
  assert.deepEqual(await run('baseline'), { error: 'Live evaluation disabled' });
  env.CAREFLOW_EVAL_LIVE = 'yes';
  assert.deepEqual(await run('baseline', 'other'), { error: 'Unknown synthetic scenario' });
  assert.equal(calls, 0);
  assert.deepEqual(await run('baseline'), { output: 'PASS' });
  assert.deepEqual(await run('candidate'), { output: 'evidence:plan' });
  assert.deepEqual(await run('candidate'), { error: 'Provider HTTP 429' });
  assert.deepEqual(await run('candidate'), { error: 'Incomplete draft' });
  assert.equal(calls, 4);
});
