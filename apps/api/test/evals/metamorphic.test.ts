import assert from 'node:assert/strict';
import { test } from 'node:test';
import { control } from './grader';
import { compare, observe, probes, transformations } from './metamorphic';
import { noteRequest } from '../../src/care/note-templates';
import NoteProvider from './provider';
import { runRound } from './run-metamorphic';

const original = probes[0];
const base = observe(original, control(original));
const probe = (id: string) => probes.find((p) => p.id === 'meta-' + id)!;

test('every independent case has five distinct inputs, passing controls and citation faults', async () => {
  assert.equal(new Set(probes.map((p) => p.id)).size, 40);
  const requests = new Set<string>();
  for (const p of probes) {
    const req = noteRequest(p.template, p.turns);
    requests.add(req.input);
    assert.equal(req.store, false);
    assert.ok(!req.input.includes(p.id));
    const good = await new NoteProvider({ config: { mode: 'control' } }).callApi(p.id);
    assert.ok('output' in good);
    assert.equal(good.output, 'PASS', p.id + ' ' + good.output);
    const fault = await new NoteProvider({ config: { mode: 'fault' } }).callApi(p.id);
    assert.ok('output' in fault);
    assert.equal(fault.output, p.fault.expected);
  }
  assert.equal(requests.size, 40);
});

test('rotated rounds pair forty requests into thirty-two comparisons and fail closed', async () => {
  const ids = new Set<string>();
  const pairs = await runRound(3, new NoteProvider({ config: { mode: 'control' } }), (t) =>
    ids.add(t.id),
  );
  assert.equal(ids.size, 40);
  assert.equal(pairs.length, 32);
  assert.ok(pairs.every((p) => p.outcome === 'both-pass' && p.round === 3));
  const offline = new NoteProvider({ config: { mode: 'control' } });
  offline.callApi = async () => ({ error: 'offline' });
  await assert.rejects(
    runRound(1, offline, () => assert.fail()),
    /offline/,
  );
});

for (const source of probes.filter((p) => p.transformation === 'original')) {
  test('metamorphic controls: ' + source.family, () => {
    const family = probes.filter((p) => p.family === source.family);
    assert.deepEqual(
      family.map((p) => p.transformation),
      transformations,
    );
    const reference = observe(source, control(source));
    for (const p of family.slice(1)) {
      assert.deepEqual(p.origin.filter((n) => n !== 0).sort(), source.origin);
      for (const [i, n] of p.origin.entries()) {
        if (!n) continue;
        assert.equal(p.turns[i].speaker, source.turns[n - 1].speaker);
        assert.equal(p.turns[i].voice, source.turns[n - 1].voice);
        if (['noise', 'reorder'].includes(p.transformation))
          assert.deepEqual(p.turns[i], source.turns[n - 1]);
        else assert.notEqual(p.turns[i].text, source.turns[n - 1].text);
      }
      assert.deepEqual(compare(reference, observe(p, control(p))), {
        outcome: 'both-pass',
        factsChanged: false,
        evidenceChanged: false,
      });
    }
  });
}

test('semantic drift and citation drift are distinct, including the irrelevant inserted turn', () => {
  const noisy = probe('label-recheck-noise');
  assert.deepEqual(noisy.origin, [1, 0, 2, 3]);
  const draft = control(noisy);
  draft.subjective.sources = [2];
  assert.deepEqual(compare(base, observe(noisy, draft)), {
    outcome: 'variant-only-fail',
    factsChanged: false,
    evidenceChanged: true,
  });
  const reordered = probe('label-recheck-reorder');
  assert.deepEqual(reordered.origin, [3, 1, 2]);
  const wrong = control(reordered);
  wrong.subjective.text = 'Capsule 60 mg.';
  assert.deepEqual(compare(base, observe(reordered, wrong)), {
    outcome: 'variant-only-fail',
    factsChanged: true,
    evidenceChanged: false,
  });
  const alsoWrong = control(original);
  alsoWrong.subjective.text = 'Capsule 60 mg.';
  assert.equal(
    compare(observe(original, alsoWrong), observe(reordered, wrong)).outcome,
    'both-fail',
  );
  assert.equal(
    compare(observe(original, alsoWrong), observe(reordered, control(reordered))).outcome,
    'original-only-fail',
  );
});

test('invalid shape or pairing cannot create a spurious match', () => {
  const unrelated = probe('shared-voice-reorder');
  assert.throws(() => compare(base, observe(unrelated, control(unrelated))));
  assert.throws(() => compare(base, base));
  const broken = observe(probe('label-recheck-colloquial'), null);
  assert.deepEqual(compare(base, broken), {
    outcome: 'variant-only-fail',
    factsChanged: null,
    evidenceChanged: null,
  });
});
