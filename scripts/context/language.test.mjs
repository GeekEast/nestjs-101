import { test } from 'node:test';
import assert from 'node:assert/strict';
import { languageErrors } from './language.mjs';

test('allow English typography, Lean operators and code', () => {
  assert.deepEqual(
    languageErrors('proof', 'CareFlow · One patient → one visit\n  · exact ⟨h, by assumption⟩'),
    [],
  );
});

test('flag mixed scripts and CJK punctuation with locations without logging the input', () => {
  for (const point of [0x4e00, 0x20000, 0x3002, 0xff0c, 0x3042, 0x0410]) {
    const symbol = String.fromCodePoint(point);
    assert.deepEqual(languageErrors('file', 'English\r\nsensitive ' + symbol + ' text'), [
      'file:2 expected English text',
    ]);
  }
});
