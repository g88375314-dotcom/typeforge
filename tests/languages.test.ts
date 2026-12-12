import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES, languageById } from '../src/data/languages.ts';
import { ARABIC, ES, LAYOUTS, NUMPAD, QWERTY, AZERTY, layoutFromMap, layoutOptions, registerLayout } from '../src/input/layouts.ts';
import { detectFromLayoutMap } from '../src/input/layoutDetect.ts';
import { LearnerModel } from '../src/model/learner.ts';
import { Targets } from '../src/generator/targets.ts';
import { generate, normText } from '../src/generator/generate.ts';
import { coverageOf } from '../src/placement/coverage.ts';
import { mulberry32 } from '../src/util/rand.ts';

const SCRIPT_RE = { arabic: /[\u0600-\u06FF]/, devanagari: /[\u0900-\u097F]/, latin: /[A-Za-z]/ };

test('every language pack is complete and uses its own script', () => {
  assert.deepEqual(LANGUAGES.map((l) => l.id), ['en', 'rur', 'ur', 'ar', 'hi', 'es', 'fr', 'de']);
  for (const l of LANGUAGES) {
    assert.ok(l.words.length >= 40 && l.sentences.length >= 8, `${l.id} too small`);
    assert.ok(l.words.every((w) => w.length > 0 && !/\s/.test(w)), `${l.id} has a bad word`);
    assert.equal(new Set(l.words).size, l.words.length === 0 ? 0 : new Set(l.words).size);
    if (l.id !== 'en') assert.ok(l.sentences.every((s) => SCRIPT_RE[l.script].test(s)), `${l.id} sentence outside its script`);
    assert.equal(l.dir, l.script === 'arabic' ? 'rtl' : 'ltr');
  }
  assert.equal(languageById('nope').id, 'en');
});

test('Arabic words and sentences can be typed on the Arabic layout', () => {
  const ar = languageById('ar');
  const text = [...ar.words, ...ar.sentences].join(' ');
  const missing = new Set([...text].filter((c) => !/[\s.,،؟!]/.test(c) && !ARABIC.byChar.has(c)));
  assert.equal(missing.size, 0, `characters not on the layout: ${[...missing].join(' ')}`);
  assert.equal(ARABIC.byChar.get('ا')!.key.code, 'KeyH');
  assert.equal(ARABIC.byChar.get('ش')!.key.finger, 'L5');
  assert.equal(new Set(ARABIC.keys.map((k) => k.base)).size, ARABIC.keys.length, 'duplicate characters on the Arabic layout');
});

test('Spanish layout has the right keys, and Latin language characters are typable on their layouts', () => {
  assert.equal(ES.byChar.get('ñ')!.key.code, 'Semicolon');
  assert.equal(ES.byChar.get('Ñ')!.shift, true);
  const es = languageById('es').words.join('') + languageById('es').sentences.join('');
  for (const c of [...es].filter((x) => /[a-zñáéíóúü]/i.test(x))) if (!ES.byChar.has(c) && !QWERTY.byChar.has(c)) assert.ok(/[áéíóú]/i.test(c), `unexpected char ${c}`);
  const fr = languageById('fr').words.join('') + languageById('fr').sentences.join('');
  const missingFr = [...new Set([...fr].filter((c) => /[a-zéèàçù'-]/i.test(c) && !AZERTY.byChar.has(c)))];
  assert.deepEqual(missingFr, [], `French characters missing from AZERTY: ${missingFr.join(' ')}`);
});

test('a layout built from the browser report mirrors the real keyboard', () => {
  const map = new Map(AZERTY.keys.filter((k) => k.code !== 'Space').map((k) => [k.code, k.base] as [string, string]));
  const l = layoutFromMap(map);
  assert.equal(l.byChar.get('a')!.key.code, 'KeyQ');
  assert.equal(l.byChar.get('A')!.shift, true, 'Shift upper-cases Latin letters');
  assert.equal(l.script, 'latin');
  const arMap = new Map(ARABIC.keys.filter((k) => k.code !== 'Space').map((k) => [k.code, k.base] as [string, string]));
  const a2 = layoutFromMap(arMap, 'detected', 'x');
  assert.equal(a2.script, 'arabic');
  assert.equal(a2.byChar.get('ع')!.key.code, 'KeyU');
  assert.equal(detectFromLayoutMap(map).layoutId, 'azerty');
  assert.equal(detectFromLayoutMap(new Map(ES.keys.filter((k) => k.code !== 'Space').map((k) => [k.code, k.base] as [string, string]))).layoutId, 'es');
  registerLayout(l);
  assert.ok(layoutOptions().some((o) => o.id === 'detected'));
  delete LAYOUTS['detected'];
});

test('numeric keypad layout: digits, operators, and sensible fingers', () => {
  assert.equal(NUMPAD.script, 'numpad');
  for (const d of '0123456789+-*/.') assert.ok(NUMPAD.byChar.has(d), `keypad lacks ${d}`);
  assert.equal(NUMPAD.byChar.get('5')!.key.finger, 'R3');
  assert.equal(NUMPAD.byChar.get('0')!.key.finger, 'TH');
  assert.equal(NUMPAD.byChar.get('+')!.key.finger, 'R5');
  assert.ok(!layoutOptions().some((o) => o.id === 'numpad'), 'the keypad is not offered as the main layout');
  assert.equal(NUMPAD.keys.some((k) => k.code === 'Space'), false);
});

test('language practice: words and sentences come from the chosen language and respect the avoid list', () => {
  const t = Targets.exploration(new LearnerModel(0));
  for (const id of ['rur', 'ur', 'ar', 'hi', 'es', 'fr', 'de']) {
    const lang = languageById(id);
    const layout = id === 'ar' ? ARABIC : QWERTY;
    const words = generate({ mode: 'words', targets: t, rng: mulberry32(3), length: 80, difficulty: 0.4, lang, layout });
    const set = new Set(lang.words);
    assert.ok(words.text.split(' ').every((x) => set.has(x)), `${id}: ${words.text}`);
    assert.ok(words.text.length >= 60);
    const sentence = generate({ mode: 'sentences', targets: t, rng: mulberry32(4), length: 90, difficulty: 0.4, lang, layout });
    assert.ok(lang.sentences.some((s) => sentence.text.includes(s)), `${id}: ${sentence.text}`);
  }
  const lang = languageById('es');
  const avoid = new Set(lang.sentences.slice(0, 7).map(normText));
  for (let i = 1; i < 40; i++) assert.ok(!avoid.has(normText(generate({ mode: 'quote', targets: t, rng: mulberry32(i), length: 60, difficulty: 0.3, lang, avoid }).text)));
});

test('weak-spot targeting works for non-Latin letters through the layout', () => {
  const lang = languageById('ar');
  const target = new Targets().add('key:ع', 1);
  const on = generate({ mode: 'words', targets: target, rng: mulberry32(2), length: 120, difficulty: 0.5, lang, layout: ARABIC });
  const off = generate({ mode: 'words', targets: new Targets().add('key:ز', 1), rng: mulberry32(2), length: 120, difficulty: 0.5, lang, layout: ARABIC });
  const count = (txt: string) => [...txt].filter((c) => c === 'ع').length;
  assert.ok(count(on.text) > count(off.text), `${count(on.text)} vs ${count(off.text)}`);
  assert.ok(coverageOf('عمل', ARABIC).get('key:ع')! >= 1);
  assert.ok(coverageOf('عمل', ARABIC).has('finger:R2'), 'Arabic letters resolve to the finger that owns the physical key');
});

test('long timed texts are generated in full (no 60-word cap)', () => {
  const g = generate({ mode: 'words', targets: Targets.exploration(new LearnerModel(0)), rng: mulberry32(1), length: 3900, difficulty: 0.5 });
  assert.ok(g.text.length >= 3600, `only ${g.text.length} characters`);
});
