import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TypingSession, type KeyEvt } from '../src/input/session.ts';

const press = (s: TypingSession, ch: string, t: number, extra: Partial<KeyEvt> = {}) => {
  const code = ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}`;
  s.keyDown({ key: ch, code, t, shift: ch !== ch.toLowerCase(), ...extra });
  s.keyUp(code, t + 80);
};

test('types a perfect text and finishes', () => {
  const s = new TypingSession('abc');
  'abc'.split('').forEach((ch, i) => press(s, ch, 1000 + i * 200));
  assert.equal(s.finished, true);
  assert.equal(s.typed, 'abc');
  assert.equal(s.metrics().errors, 0);
});

test('records latency, dwell and flight', () => {
  const s = new TypingSession('ab');
  press(s, 'a', 1000);
  press(s, 'b', 1200);
  const b = s.keystrokes[1]!;
  assert.equal(b.latency, 200);
  assert.equal(b.dwell, 80);
  assert.equal(b.flight, 120);
});

test('backspace correction is measured', () => {
  const s = new TypingSession('abc');
  press(s, 'a', 1000);
  press(s, 's', 1200);                       // wrong (adjacent to... expected b)
  s.keyDown({ key: 'Backspace', code: 'Backspace', t: 1500 });
  press(s, 'b', 1700);
  press(s, 'c', 1900);
  const m = s.metrics();
  assert.equal(s.typed, 'abc');
  assert.equal(m.errors, 1);
  assert.equal(m.uncorrectedErrors, 0);
  assert.equal(m.correctionMs, 300);
  assert.ok(m.rawAccuracy < 1 && m.netAccuracy === 1);
});

test('held key (repeat) is ignored; synthetic events are blocked', () => {
  const s = new TypingSession('ab');
  press(s, 'a', 1000);
  s.keyDown({ key: 'a', code: 'KeyA', t: 1050, repeat: true });
  s.keyDown({ key: 'b', code: 'KeyB', t: 1100, trusted: false });
  assert.equal(s.length, 1);
  assert.equal(s.ignoredRepeats, 1);
  assert.equal(s.blockedSynthetic, 1);
});

test('stop-on-error mode holds the cursor until the right key', () => {
  const s = new TypingSession('ab', { errorMode: 'stop' });
  press(s, 'a', 1000);
  press(s, 'x', 1200);
  assert.equal(s.length, 1);
  press(s, 'b', 1500);
  assert.equal(s.typed, 'ab');
  assert.equal(s.keystrokes[1]!.corrected, true);
  assert.equal(s.keystrokes[1]!.correctionMs, 300);
});

test('shortcuts and modifier-only keys are ignored', () => {
  const s = new TypingSession('a');
  s.keyDown({ key: 'Shift', code: 'ShiftLeft', t: 900 });
  s.keyDown({ key: 'c', code: 'KeyC', t: 950, ctrl: true });
  assert.equal(s.keystrokes.length, 0);
});

test('IME composition commits characters', () => {
  const s = new TypingSession('hi');
  s.composition('hi', 1000);
  assert.equal(s.finished, true);
  assert.equal(s.keystrokes[0]!.kind, 'ime');
});

test('backspace can be blocked', () => {
  const s = new TypingSession('ab', { backspace: 'block' });
  press(s, 'x', 1000);
  s.keyDown({ key: 'Backspace', code: 'Backspace', t: 1100 });
  assert.equal(s.length, 1);
});
