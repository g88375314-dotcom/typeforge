import { test } from 'node:test';
import assert from 'node:assert/strict';
import { betaCdf, betaQuantile, credibleInterval, logGamma, slope } from '../src/model/stats.ts';
import { bktUpdate, isMastered, BKT_DEFAULT } from '../src/model/bkt.ts';
import { initSrs, intervalDays, retrievability, reviewSrs } from '../src/model/srs.ts';
import { fitPowerLaw, isPlateau, predict, xToReach } from '../src/model/curve.ts';
import { LearnerModel } from '../src/model/learner.ts';
import { CORPUS, mulberry32, typeText } from './helpers/sim.ts';

const near = (a: number, b: number, tol: number, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ~${b}, got ${a}`);

test('logGamma / Beta CDF / quantile are numerically right', () => {
  near(logGamma(5), Math.log(24), 1e-9);
  near(betaCdf(0.5, 2, 2), 0.5, 1e-9);
  near(betaCdf(0.3, 1, 1), 0.3, 1e-9);                       // uniform
  near(betaQuantile(0.5, 5, 5), 0.5, 1e-6);
  const [lo, hi] = credibleInterval(1, 1, 0.9);               // uniform 90% interval
  near(lo, 0.05, 1e-6); near(hi, 0.95, 1e-6);
});

test('Beta posterior narrows with evidence', () => {
  const [l1, h1] = credibleInterval(3 + 1, 27 + 1);
  const [l2, h2] = credibleInterval(30 + 1, 270 + 1);
  assert.ok(h2 - l2 < (h1 - l1) / 2);
});

test('slope', () => { near(slope([1, 2, 3, 4]), 1, 1e-12); near(slope([5, 5, 5]), 0, 1e-12); });

test('BKT rises with successes, falls with failures, reaches mastery', () => {
  let p = BKT_DEFAULT.pInit;
  for (let i = 0; i < 12; i++) p = bktUpdate(p, true);
  assert.ok(isMastered(p), `p=${p}`);
  const after = bktUpdate(p, false);
  assert.ok(after < p);
});

test('SRS: R(0)=1, R(S)=0.9, intervals grow with good reviews and shrink on lapse', () => {
  near(retrievability(0, 3), 1, 1e-12);
  near(retrievability(3, 3), 0.9, 1e-9);
  near(intervalDays(5), 5, 1e-9);
  let st = initSrs(3, 0);
  const intervals: number[] = [];
  for (let i = 0; i < 4; i++) { const now = st.due; st = reviewSrs(st, 3, now); intervals.push(intervalDays(st.s)); }
  for (let i = 1; i < intervals.length; i++) assert.ok(intervals[i]! > intervals[i - 1]!);
  const lapsed = reviewSrs(st, 1, st.due);
  assert.ok(lapsed.s < st.s && lapsed.lapses === 1);
  const easy = reviewSrs(st, 4, st.due), hard = reviewSrs(st, 2, st.due);
  assert.ok(easy.s > hard.s);
});

test('power-law fit recovers parameters, forecasts, and detects plateau', () => {
  const pts = Array.from({ length: 12 }, (_, i) => ({ x: i + 1, y: 400 * (i + 1) ** -0.3 }));
  const f = fitPowerLaw(pts)!;
  near(f.b, 0.3, 1e-6); near(f.a, 400, 1e-3); near(f.r2, 1, 1e-9);
  near(predict(f, 20), 400 * 20 ** -0.3, 1e-3);
  near(xToReach(f, 200)!, (400 / 200) ** (1 / 0.3), 1e-3);
  assert.equal(isPlateau([300, 290, 280, 270, 262, 255, 250, 246, 243, 240]), false);
  assert.equal(isPlateau([300, 250, 220, 200, 190, 180, 180, 179, 180, 179, 180, 180, 179, 180, 180, 180]), true);
  assert.equal(fitPowerLaw([{ x: 1, y: 1 }]), null);
});

/* ---------- simulated typist: weaknesses must be found within a bounded number of keystrokes ---------- */
const weakTypist = {
  baseMs: 190, jitter: 0.25,
  fingerMult: { L5: 1.9 },                       // slow left pinky: q a z
  fingerErr: { L5: 0.08 },
  transpose: { th: 0.35 },
  baseErr: 0.015,
};

function trainSessions(n: number, seed = 7) {
  const rng = mulberry32(seed);
  const model = new LearnerModel(0);
  let keys = 0;
  for (let i = 0; i < n; i++) {
    const text = CORPUS[i % CORPUS.length]!;
    const s = typeText(text, weakTypist, rng, 1000);
    model.ingestSession(s, { now: i * 3_600_000 });
    keys += s.keystrokes.filter((k) => k.kind !== 'backspace').length;
  }
  return { model, keys };
}

test('simulated typist: slow left pinky is identified within a bounded number of keystrokes', () => {
  const { model, keys } = trainSessions(12);
  assert.ok(keys < 1700, `used ${keys} keystrokes`);
  const l5 = model.estimate(model.items.get('finger:L5')!);
  const r2 = model.estimate(model.items.get('finger:R2')!);
  assert.ok(l5.ms > r2.ms * 1.4, `L5 ${l5.ms} vs R2 ${r2.ms}`);
  const top = model.weaknesses({ limit: 8, cats: ['key'] }).map((w) => w.id);
  assert.ok(top.includes('key:a'), `top keys: ${top.join(',')}`);
  const names = model.patterns().map((p) => p.name.toLowerCase());
  assert.ok(names.some((n) => n.includes('left pinky')), names.join(' | '));
});

test('simulated typist: an error-prone finger is flagged by its error rate', () => {
  const rng = mulberry32(9);
  const m = new LearnerModel(0);
  const sloppy = { baseMs: 190, jitter: 0.2, fingerErr: { L5: 0.22 }, baseErr: 0.01 };
  let keys = 0;
  for (let i = 0; i < 12; i++) { const s = typeText(CORPUS[i % 6]!, sloppy, rng); m.ingestSession(s, { now: i }); keys += s.keystrokes.length; }
  assert.ok(keys < 1800, `used ${keys}`);
  assert.ok(m.patterns().some((p) => p.id.startsWith('fr:L5') || p.id === 'finger:L5'), m.patterns().map((p) => p.id).join(','));
});

test("simulated typist: 'th' transposition pattern is named in plain language", () => {
  const { model } = trainSessions(12);
  const p = model.patterns().find((x) => x.id === 'trans:th');
  assert.ok(p, 'no th transposition pattern');
  assert.match(p!.name, /'th' → 'ht'/);
});

test('a clean fast typist has no flagged finger patterns', () => {
  const rng = mulberry32(3);
  const model = new LearnerModel(0);
  for (let i = 0; i < 12; i++) model.ingestSession(typeText(CORPUS[i % 6]!, { baseMs: 170, jitter: 0.15, baseErr: 0.01 }, rng), { now: i });
  assert.equal(model.patterns().filter((p) => p.id.startsWith('fr:') || p.id.startsWith('finger:')).length, 0);
});

test('weakness score is frequency-weighted (a frequent bad key outranks a rare equally-bad key)', () => {
  const m = new LearnerModel(0);
  const rng = mulberry32(11);
  for (let i = 0; i < 12; i++) m.ingestSession(typeText(CORPUS[i % 6]!, weakTypist, rng), { now: i });
  const w = m.weaknesses({ limit: 50, cats: ['key'] });
  const score = (id: string) => w.find((x) => x.id === id)?.score ?? 0;
  assert.ok(score('key:a') > score('key:q'), `a=${score('key:a')} q=${score('key:q')}`);
});

test('learner improves: error posterior and speed move as the simulated user improves', () => {
  const rng = mulberry32(5);
  const m = new LearnerModel(0);
  for (let i = 0; i < 10; i++) m.ingestSession(typeText(CORPUS[i % 6]!, weakTypist, rng), { now: i * 1000 });
  const before = m.estimate(m.items.get('finger:L5')!);
  const better = { ...weakTypist, fingerMult: { L5: 1.0 }, fingerErr: { L5: 0.005 }, transpose: {} };
  for (let i = 0; i < 40; i++) m.ingestSession(typeText(CORPUS[i % 6]!, better, rng), { now: 1e7 + i * 1000 });
  const after = m.estimate(m.items.get('finger:L5')!);
  assert.ok(after.ms < before.ms, `${after.ms} < ${before.ms}`);
  assert.ok(after.errMean < before.errMean);
  assert.ok(m.curve('finger:L5') !== null);
});

test('explain() shows the data behind a recommendation', () => {
  const { model } = trainSessions(8);
  const e = model.explain('key:a')!;
  assert.match(e.title, /Key/);
  assert.ok(e.lines.length >= 3 && e.lines.every((l) => l.length > 10));
  assert.equal(model.explain('key:nope'), null);
});

test('model survives a JSON round-trip and rejects corrupt data', () => {
  const { model } = trainSessions(4);
  const back = LearnerModel.fromJSON(JSON.parse(JSON.stringify(model.toJSON())));
  assert.equal(back.items.size, model.items.size);
  assert.equal(back.sessions, model.sessions);
  assert.throws(() => LearnerModel.fromJSON({ version: 2 }));
  assert.throws(() => LearnerModel.fromJSON({ version: 1, items: { 'key:a': { n: 'x' } }, tags: {} }));
});

test('due() returns reviewed items once their interval has elapsed', () => {
  const { model } = trainSessions(3);
  assert.equal(model.due(0).length, 0);
  assert.ok(model.due(1e12).length > 0);
});
