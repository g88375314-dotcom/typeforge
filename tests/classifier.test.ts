import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignTexts, classifyKeystroke, summarizeAlignment } from '../src/input/classifier.ts';
import { QWERTY } from '../src/input/layouts.ts';

const c = (exp: string, typed: string, code: string, prev: string | null = null) =>
  classifyKeystroke(QWERTY, exp, typed, code, prev);

test('correct key is not an error', () => assert.equal(c('a', 'a', 'KeyA'), null));
test('adjacent-key slip (s for a)', () => assert.equal(c('a', 's', 'KeyS'), 'adjacent-slip'));
test('same-finger confusion (u for m)', () => assert.equal(c('u', 'm', 'KeyM'), 'same-finger'));
test('wrong hand (a for k)', () => assert.equal(c('a', 'k', 'KeyK'), 'wrong-hand'));
test('capitalization / shift error', () => assert.equal(c('a', 'A', 'KeyA'), 'shift-case'));
test('shift error on punctuation (; vs :)', () => assert.equal(c(';', ':', 'Semicolon'), 'shift-case'));
test('double-letter slip', () => assert.equal(c('o', 'l', 'KeyL', 'l'), 'double-letter'));
test('number-row slip', () => assert.equal(c('5', '4', 'Digit4'), 'punct-number'));
test('layout confusion: right physical key, other char', () => assert.equal(c('a', 'q', 'KeyA'), 'layout-confusion'));

test('alignment: transposition th->ht', () => {
  const s = summarizeAlignment(alignTexts('the', 'hte'));
  assert.equal(s.transposition, 1);
  assert.equal(s.substitution, 0);
});
test('alignment: omission', () => assert.equal(summarizeAlignment(alignTexts('hello', 'helo')).omission, 1));
test('alignment: insertion', () => assert.equal(summarizeAlignment(alignTexts('cat', 'caat')).insertion, 1));
test('alignment: substitution', () => assert.equal(summarizeAlignment(alignTexts('cat', 'cut')).substitution, 1));
test('alignment: identical text is all matches', () => {
  const s = summarizeAlignment(alignTexts('same', 'same'));
  assert.deepEqual(s, { match: 4, substitution: 0, omission: 0, insertion: 0, transposition: 0 });
});
