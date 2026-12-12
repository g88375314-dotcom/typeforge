import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORDS } from '../src/data/words.ts';
import { BIGRAMS, TRIGRAMS } from '../src/data/ngrams.ts';
import { CODE, CODE_LANGS } from '../src/data/corpus.ts';
import { LearnerModel } from '../src/model/learner.ts';
import { Targets } from '../src/generator/targets.ts';
import { generate, type GenMode } from '../src/generator/generate.ts';
import { difficultyOf, pronounceability, scoreText } from '../src/generator/score.ts';
import { QWERTY } from '../src/input/layouts.ts';
import { betaSample, gamma, mulberry32 } from '../src/util/rand.ts';
import { CORPUS, typeText } from './helpers/sim.ts';

const weak = { baseMs: 190, jitter: 0.25, fingerMult: { L5: 1.9 }, fingerErr: { L5: 0.12 }, transpose: { th: 0.35 }, baseErr: 0.015 };
function trained(seed = 5, sessions = 14) {
  const rng = mulberry32(seed);
  const m = new LearnerModel(0);
  for (let i = 0; i < sessions; i++) m.ingestSession(typeText(CORPUS[i % 6]!, weak, rng), { now: i });
  return m;
}
const MODES: GenMode[] = ['words', 'pseudo', 'sentences', 'paragraph', 'quote', 'numbers', 'symbols', 'code', 'keys'];
const typable = (t: string) => [...t].every((c) => QWERTY.byChar.has(c));

test('bundled data: de-duplicated lowercase words and consistent n-gram tables', () => {
  assert.ok(WORDS.length > 1000);
  assert.equal(new Set(WORDS).size, WORDS.length);
  assert.ok(WORDS.every((w) => /^[a-z]+$/.test(w)));
  assert.equal(WORDS[0], 'the');
  assert.ok((TRIGRAMS['^^t'] ?? 0) > 0 && (BIGRAMS['th'] ?? 0) > (BIGRAMS['qx'] ?? 0));
});

test('targets come from the weakest items and are normalised', () => {
  const t = Targets.fromModel(trained());
  const sum = [...t.weights.values()].reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  const top = t.top(8).map(([k]) => k);
  assert.ok(top.includes('key:a') || top.includes('key:h'), top.join(','));
  assert.ok(top.some((k) => k === 'bigram:th' || k === 'word:the'), top.join(','));
});

test('finger targets expand into that finger\'s keys; an empty model falls back to exploration', () => {
  const t = Targets.fromItems(['finger:L5']);
  assert.ok(t.weights.has('key:q') && t.weights.has('key:a') && t.weights.has('key:z') && !t.weights.has('finger:L5'));
  const e = Targets.fromModel(new LearnerModel(0));
  assert.ok(e.size > 10);
});

test('every mode returns typable text near the requested length, deterministically', () => {
  const t = Targets.fromModel(trained());
  for (const mode of MODES) {
    const spec = { mode, targets: t, length: mode === 'paragraph' ? 220 : 90, difficulty: 0.4 } as const;
    const a = generate({ ...spec, rng: mulberry32(3) });
    const b = generate({ ...spec, rng: mulberry32(3) });
    assert.equal(a.text, b.text, `${mode} not deterministic`);
    assert.ok(typable(a.text), `${mode} has untypable chars: ${a.text}`);
    assert.ok(a.text.length >= spec.length * 0.35 && a.text.length <= spec.length * 2.2, `${mode} length ${a.text.length}`);
  }
});

test('targeted text is much denser in the weak items than untargeted text', () => {
  const real = Targets.fromModel(trained());
  const other = Targets.fromItems(['key:q', 'key:z', 'key:x', 'bigram:xy']);
  let on = 0, off = 0;
  for (let s = 1; s <= 12; s++) {
    on += scoreText(generate({ mode: 'words', targets: real, rng: mulberry32(s), length: 90, difficulty: 0.4 }).text, real).density;
    off += scoreText(generate({ mode: 'words', targets: other, rng: mulberry32(s), length: 90, difficulty: 0.4 }).text, real).density;
  }
  assert.ok(on > off * 1.3, `targeted ${on / 12} vs untargeted ${off / 12}`);
});

test('generated prose stays readable (real words, natural sentences)', () => {
  const t = Targets.fromModel(trained());
  for (const mode of ['words', 'sentences', 'paragraph', 'quote'] as GenMode[]) {
    for (let s = 1; s <= 6; s++) assert.ok(generate({ mode, targets: t, rng: mulberry32(s), length: 100, difficulty: 0.5 }).score.naturalness >= 0.78, mode);
  }
});

test('pseudo-words are pronounceable and lean toward the targets', () => {
  const t = Targets.fromItems(['key:q', 'bigram:th', 'trigram:thr']);
  const base = Targets.fromItems(['key:e']);
  let hit = 0, hitBase = 0;
  for (let s = 1; s <= 10; s++) {
    const g = generate({ mode: 'pseudo', targets: t, rng: mulberry32(s), length: 80, difficulty: 0.4 });
    assert.ok(g.score.naturalness >= 0.5, g.text);
    hit += (g.text.match(/th|q/g) ?? []).length;
    hitBase += (generate({ mode: 'pseudo', targets: base, rng: mulberry32(s), length: 80, difficulty: 0.4 }).text.match(/th|q/g) ?? []).length;
  }
  assert.ok(hit > hitBase, `${hit} vs ${hitBase}`);
});

test('requested difficulty shows up in the output', () => {
  const t = Targets.exploration(new LearnerModel(0));
  const avg = (d: number) => { let s = 0; for (let i = 1; i <= 12; i++) s += generate({ mode: 'words', targets: t, rng: mulberry32(i), length: 90, difficulty: d }).score.difficulty; return s / 12; };
  assert.ok(avg(0.9) > avg(0.1) + 0.05, `${avg(0.1)} vs ${avg(0.9)}`);
});

test('scoring: gibberish is less natural than prose, symbols are harder than home row', () => {
  const t = new Targets().add('key:e', 1);
  assert.ok(scoreText('the garden was quiet and warm', t).naturalness > scoreText('xqzv kjwp zzqx bnvc', t).naturalness + 0.25);
  assert.ok(pronounceability('there') > pronounceability('qzxkw'));
  assert.ok(difficultyOf('#$% ^&* (){} [] @@') > difficultyOf('ask a dad; had a flask') + 0.2);
});

test('code templates fill every placeholder and number mode has no letters', () => {
  const t = Targets.exploration(new LearnerModel(0));
  for (const lang of CODE_LANGS) {
    for (let s = 1; s <= 8; s++) {
      const g = generate({ mode: 'code', codeLang: lang, targets: t, rng: mulberry32(s * 7), length: 60, difficulty: 0.5 });
      assert.ok(!/\{(w|w2|w3|W|n)\}/.test(g.text), `${lang}: ${g.text}`);
      assert.ok(!g.text.includes('\u0001') && !g.text.includes('\u0002'));
    }
    assert.ok(CODE[lang].length >= 3);
  }
  const n = generate({ mode: 'numbers', targets: t, rng: mulberry32(1), length: 80, difficulty: 0.5 });
  assert.ok(!/[a-z]/i.test(n.text), n.text);
});

test('custom text mode uses the user\'s own words', () => {
  const custom = 'Patients presented with fever and a persistent cough. The physician ordered a chest radiograph. Follow-up was scheduled within two weeks.';
  const g = generate({ mode: 'custom', customText: custom, targets: Targets.exploration(new LearnerModel(0)), rng: mulberry32(2), length: 70, difficulty: 0.5 });
  assert.ok(custom.includes(g.text.trim().slice(0, 20)), g.text);
});

test('keys drill uses only the target keys', () => {
  const t = Targets.fromItems(['key:q', 'key:a', 'key:z']);
  const g = generate({ mode: 'keys', targets: t, rng: mulberry32(4), length: 40, difficulty: 0.2 });
  assert.ok(/^[qaz ]+$/.test(g.text), g.text);
});

test('RNG samplers have the right means', () => {
  const rng = mulberry32(99);
  let g = 0, b = 0;
  for (let i = 0; i < 4000; i++) { g += gamma(3, rng); b += betaSample(2, 8, rng); }
  assert.ok(Math.abs(g / 4000 - 3) < 0.15, `gamma ${g / 4000}`);
  assert.ok(Math.abs(b / 4000 - 0.2) < 0.01, `beta ${b / 4000}`);
});
