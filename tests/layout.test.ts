import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectFromLayoutMap, detectLayout, detectScript, type KeyPair } from '../src/input/layoutDetect.ts';
import { classifyKeystroke } from '../src/input/classifier.ts';
import { AZERTY, COLEMAK, DVORAK, LAYOUTS, QWERTY, QWERTZ, layoutById } from '../src/input/layouts.ts';

const LATIN_BY_LETTERS = Object.values(LAYOUTS).filter((l) => l.script === 'latin' && l.id !== 'es');   // Spanish shares QWERTY's letters, so a typed pangram cannot tell them apart

const SAMPLE = 'pack my box with five dozen liquor jugs';

/** What a typist on layout L produces when typing SAMPLE: (physical key, character) for every letter. */
const pairsFor = (id: string, text = SAMPLE): KeyPair[] => {
  const l = layoutById(id);
  return [...text].flatMap((ch) => { const hit = l.byChar.get(ch); return hit ? [{ code: hit.key.code, key: ch }] : []; });
};

test('every layout is detected as itself from typing a short pangram', () => {
  for (const { id } of LATIN_BY_LETTERS) {
    const d = detectLayout(pairsFor(id));
    assert.equal(d.layoutId, id, `${id} detected as ${d.layoutId}`);
    assert.ok(d.confidence > 0.6, `${id} confidence ${d.confidence}`);
  }
});

test('getLayoutMap detection is instant and reads ISO keyboards', () => {
  const map = new Map(AZERTY.keys.filter((k) => k.code !== 'Space').map((k) => [k.code, k.base] as [string, string]));
  assert.equal(detectFromLayoutMap(map).layoutId, 'azerty');
  assert.equal(detectFromLayoutMap(map).physical, 'ansi');
  map.set('IntlBackslash', '<');
  assert.equal(detectFromLayoutMap(map).physical, 'iso');
});

test('no discriminating key presses -> QWERTY guess with low confidence', () => {
  const d = detectLayout([{ code: 'KeyD', key: 'd' }, { code: 'KeyF', key: 'f' }]);
  assert.equal(d.layoutId, 'qwerty');
  assert.ok(d.confidence <= 0.4);
  assert.equal(detectLayout([]).confidence, 0);
});

test('non-Latin scripts are recognised (Arabic, Urdu, Hindi)', () => {
  assert.equal(detectScript([{ code: 'KeyQ', key: 'ض' }]), 'arabic');
  assert.equal(detectScript([{ code: 'KeyQ', key: 'ض' }, { code: 'KeyX', key: 'ڑ' }]), 'urdu');
  assert.equal(detectScript([{ code: 'KeyQ', key: 'ौ' }]), 'devanagari');
  const d = detectLayout([{ code: 'KeyQ', key: 'ض' }]);
  assert.equal(d.layoutId, 'arabic', 'Arabic letters on their usual keys are recognised as the Arabic layout');
  assert.equal(d.script, 'arabic');
  assert.equal(detectLayout([{ code: 'KeyQ', key: 'ौ' }]).layoutId, null, 'Hindi has no static table; the browser-detected layout is used instead');
});

test('layout tables are internally consistent', () => {
  for (const l of Object.values(LAYOUTS).filter((x) => x.script === 'latin')) {
    for (const ch of 'abcdefghijklmnopqrstuvwxyz') assert.ok(l.byChar.has(ch), `${l.id} lacks ${ch}`);
    const bases = l.keys.map((k) => k.base);
    assert.equal(new Set(bases).size, bases.length, `${l.id} has duplicate base characters`);
    assert.equal(l.keys.length, QWERTY.keys.length);
  }
  assert.equal(DVORAK.byChar.get('e')!.key.code, 'KeyD');
  assert.equal(COLEMAK.byChar.get('r')!.key.code, 'KeyS');
  assert.equal(QWERTZ.byChar.get('z')!.key.code, 'KeyY');
  assert.equal(AZERTY.byChar.get('a')!.key.code, 'KeyQ');
});

test('finger ownership follows the physical key on every layout', () => {
  assert.equal(DVORAK.byChar.get('a')!.key.finger, 'L5');
  assert.equal(DVORAK.byChar.get('s')!.key.finger, 'R5');       // Dvorak 's' sits on the QWERTY ';' key
  assert.equal(COLEMAK.byChar.get('o')!.key.finger, 'R5');
});

test('error classification is layout-aware', () => {
  // On Dvorak, expected 'a' (KeyA) and typed 'o' (KeyS) are neighbours.
  assert.equal(classifyKeystroke(DVORAK, 'a', 'o', 'KeyS', null), 'adjacent-slip');
  // On QWERTY the same characters are on opposite sides of the keyboard.
  assert.equal(classifyKeystroke(QWERTY, 'a', 'o', 'KeyO', null), 'wrong-hand');
});
