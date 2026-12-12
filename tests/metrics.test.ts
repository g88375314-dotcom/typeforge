import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TypingSession } from '../src/input/session.ts';
import { ACC_EXPONENT, mad, median } from '../src/analytics/metrics.ts';

function run(text: string, gapFor: (i: number) => number, wrongAt: number[] = []) {
  const s = new TypingSession(text);
  let t = 1000;
  [...text].forEach((ch, i) => {
    const typed = wrongAt.includes(i) ? (ch === 'z' ? 'y' : 'z') : ch;
    s.keyDown({ key: typed, code: typed === ' ' ? 'Space' : `Key${typed.toUpperCase()}`, t });
    t += gapFor(i);
  });
  return s;
}

test('60 WPM = 5 chars/sec = 200 ms per key', () => {
  const text = 'the quick brown fox jumps over the lazy dog again';
  const s = run(text, () => 200);
  const m = s.metrics();
  assert.ok(Math.abs(m.grossWpm - 60 * (text.length / (text.length - 1))) < 0.5, `gross ${m.grossWpm}`);
  assert.equal(m.rawAccuracy, 1);
  assert.ok(m.consistency > 95);
  assert.ok(m.rhythm > 95);
  assert.ok(Math.abs(m.burstWpm - 60) < 0.5);
});

test('uncorrected errors reduce net WPM and effective WPM', () => {
  const text = 'the quick brown fox jumps over the lazy dog again';
  const clean = run(text, () => 200).metrics();
  const sloppy = run(text, () => 200, [3, 10, 20, 30]).metrics();
  assert.equal(sloppy.uncorrectedErrors, 4);
  assert.ok(sloppy.netWpm < clean.netWpm);
  assert.ok(sloppy.effectiveWpm < sloppy.netWpm);
  assert.ok(Math.abs(sloppy.effectiveWpm - sloppy.netWpm * sloppy.rawAccuracy ** ACC_EXPONENT) < 1e-9);
  assert.ok(sloppy.errorsPer100 > 7 && sloppy.errorsPer100 < 9);
});

test('erratic timing lowers consistency; steady timing does not', () => {
  const text = 'the quick brown fox jumps over the lazy dog again';
  const steady = run(text, () => 200).metrics();
  const erratic = run(text, (i) => (i % 2 ? 80 : 520)).metrics();
  assert.ok(erratic.consistency < steady.consistency - 30);
});

test('fatigue drift is negative when the typist slows down', () => {
  const text = 'the quick brown fox jumps over the lazy dog again and again';
  const m = run(text, (i) => 150 + i * 6).metrics();
  assert.ok(m.fatigueDriftPct !== null && m.fatigueDriftPct < -10, `drift ${m.fatigueDriftPct}`);
});

test('median and MAD helpers', () => {
  assert.equal(median([1, 3, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(mad([1, 1, 2, 2, 4, 6, 9]), 1);
});
