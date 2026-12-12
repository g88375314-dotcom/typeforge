import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LESSONS, lessonForItem, type LessonType } from '../src/curriculum/lessons.ts';
import { GRAPH, computeGraph, explainNode, nextNode } from '../src/curriculum/graph.ts';
import { sampleCost, thompsonSelect } from '../src/curriculum/bandit.ts';
import { DifficultyController } from '../src/curriculum/difficulty.ts';
import { DEFAULT_PREFS, SessionRunner, phaseBudgets, type Exercise, type Phase, type PlanPrefs } from '../src/curriculum/planner.ts';
import { LearnerModel, type ItemStat } from '../src/model/learner.ts';
import { QWERTY } from '../src/input/layouts.ts';
import { TypingSession } from '../src/input/session.ts';
import { mulberry32 } from '../src/util/rand.ts';
import { CORPUS, typeText, type Typist } from './helpers/sim.ts';

const weak: Typist = { baseMs: 190, jitter: 0.25, fingerMult: { L5: 1.9 }, fingerErr: { L5: 0.1 }, transpose: { th: 0.3 }, baseErr: 0.02 };
const clean: Typist = { baseMs: 150, jitter: 0.1, baseErr: 0.004 };
const sloppy: Typist = { baseMs: 170, jitter: 0.2, baseErr: 0.16, correctProb: 0.3 };
const DAY = 86_400_000;

function train(ty: Typist, sessions: number, seed = 5, texts = CORPUS): LearnerModel {
  const rng = mulberry32(seed);
  const m = new LearnerModel(0);
  for (let i = 0; i < sessions; i++) m.ingestSession(typeText(texts[i % texts.length]!, ty, rng), { now: i * 1000 });
  return m;
}
function runDay(model: LearnerModel, prefs: PlanPrefs, ty: Typist, seed: number, now: number, startLevel?: number) {
  const rng = mulberry32(seed);
  const runner = new SessionRunner(model, prefs, { rng, now: () => now, startLevel });
  const exercises: Exercise[] = [];
  for (let ex = runner.next(); ex && exercises.length < 120; ex = runner.next()) {
    exercises.push(ex);
    runner.complete(typeText(ex.text, ty, rng));
  }
  return { runner, exercises };
}

/* ------------------------------ lessons ------------------------------ */
test('every lesson type has a definition and items map to a sensible lesson', () => {
  const all: LessonType[] = ['warmup', 'finger-position', 'accuracy', 'speed', 'rhythm', 'burst', 'bigram', 'trigram', 'wordlist', 'sentences', 'paragraph', 'error-correction', 'numbers', 'symbols', 'code', 'blind', 'zen'];
  for (const t of all) assert.equal(LESSONS[t].type, t);
  assert.equal(lessonForItem('bigram:th', false), 'bigram');
  assert.equal(lessonForItem('number:5', false), 'numbers');
  assert.equal(lessonForItem('punct:;', false), 'symbols');
  assert.equal(lessonForItem('key:a', true), 'accuracy');
  assert.equal(lessonForItem('key:a', false), 'finger-position');
  assert.equal(LESSONS.accuracy.errorMode, 'stop');
  assert.equal(LESSONS.speed.backspace, 'block');
  assert.ok(LESSONS.rhythm.metronome && LESSONS.blind.blind && LESSONS.zen.noTimer);
});

/* ------------------------------ skill graph ------------------------------ */
test('the skill graph is a valid DAG in learning order', () => {
  const seen = new Set<string>();
  for (const n of GRAPH) {
    assert.ok(!seen.has(n.id), `duplicate ${n.id}`);
    for (const p of n.prereqs) assert.ok(seen.has(p), `${n.id} needs ${p} first`);
    if (!n.comingSoon) assert.ok(n.items.length > 0, `${n.id} has no items`);
    seen.add(n.id);
  }
  assert.ok(GRAPH.length >= 25);
});

test('a new user starts at the home row; everything else is locked or coming later', () => {
  const infos = computeGraph(new LearnerModel(0));
  const st = (id: string) => infos.find((i) => i.node.id === id)!;
  assert.equal(st('hr-index').status, 'recommended');
  assert.equal(st('hr-all').status, 'locked');
  assert.deepEqual(st('hr-all').blockedBy, ['hr-index']);
  assert.equal(st('numpad').status, 'soon');
  assert.equal(nextNode(infos)!.node.id, 'hr-index');
});

test('mastering the home-row index keys completes that node and unlocks the next', () => {
  const m = train(clean, 8, 3, ['fjfj ghgh fhfh jgjg hghg fgfg jhjh', 'fgh jhg fjh gfj hjf gjh', 'hgfj jhgf fhjg gjhf jfgh']);
  const infos = computeGraph(m);
  const st = (id: string) => infos.find((i) => i.node.id === id)!;
  assert.equal(st('hr-index').status, 'completed', `mastery ${st('hr-index').mastery}`);
  assert.ok(['current', 'recommended'].includes(st('hr-all').status), st('hr-all').status);   // unlocked, not yet started
  assert.equal(st('top-index').status, 'locked');
  assert.ok(explainNode(m, infos, 'hr-all').some((l) => l.includes('Prerequisites done: 1 of 1')));
});

test('speed nodes also need an absolute pace, not just mastery', () => {
  const texts = ['the rate is hard so he reads', 'these ideas are thin and old', 'her dad had a rose and a sea', 'sold the oats and shared the tea'];
  const slow = computeGraph(train({ baseMs: 420, jitter: 0.1, baseErr: 0.003 }, 14, 4, texts)).find((i) => i.node.id === 'speed-build')!;
  const fast = computeGraph(train({ baseMs: 140, jitter: 0.1, baseErr: 0.003 }, 14, 4, texts)).find((i) => i.node.id === 'speed-build')!;
  assert.notEqual(slow.status, 'completed');
  assert.equal(fast.status, 'completed', `mastery ${fast.mastery}, seen ${fast.seen}/${fast.total}`);
});

/* ------------------------------ bandit ------------------------------ */
test('Thompson sampling mostly exploits the confident weak spots', () => {
  const m = train(weak, 14);
  const top5 = new Set(m.weaknesses({ limit: 5, minN: 2 }).map((w) => w.id));
  const rng = mulberry32(8);
  let inTop = 0;
  for (let i = 0; i < 100; i++) if (top5.has(thompsonSelect(m, { k: 1, rng })[0]!.id)) inTop++;
  assert.ok(inTop >= 55, `only ${inTop}/100 picks were among the top-5 weaknesses`);
});

test('uncertain items get wider draws than confident ones (that is what drives exploration)', () => {
  const m = train(weak, 6);
  const base = m.items.get('key:e')!;
  const mk = (a: number, b: number, msN: number): ItemStat => ({ ...base, a, b, msN, samples: Array.from({ length: Math.min(60, msN) }, (_, i) => 200 + (i % 7) * 5) });
  const rng = mulberry32(2);
  const sd = (it: ItemStat) => { const xs = Array.from({ length: 400 }, () => sampleCost(m, it, 200, 0.03, rng)); const mu = xs.reduce((s, v) => s + v, 0) / xs.length; return Math.sqrt(xs.reduce((s, v) => s + (v - mu) ** 2, 0) / xs.length); };
  assert.ok(sd(mk(3, 7, 6)) > sd(mk(300, 700, 600)) * 2);
});

test('bandit respects category filters, exclusions and the seed', () => {
  const m = train(weak, 10);
  const cats = thompsonSelect(m, { k: 6, rng: mulberry32(1), cats: ['bigram'] });
  assert.ok(cats.length > 0 && cats.every((p) => p.id.startsWith('bigram:')));
  const first = thompsonSelect(m, { k: 3, rng: mulberry32(1) });
  assert.deepEqual(first.map((p) => p.id), thompsonSelect(m, { k: 3, rng: mulberry32(1) }).map((p) => p.id));
  const ex = thompsonSelect(m, { k: 3, rng: mulberry32(1), exclude: new Set(first.map((p) => p.id)) });
  assert.ok(ex.every((p) => !first.some((f) => f.id === p.id)));
});

/* ------------------------------ difficulty ------------------------------ */
const metrics = (acc: number, wpm = 50) => ({ rawAccuracy: acc, netWpm: wpm }) as never;
test('difficulty holds in the 90-95% zone, rises when too easy, falls when too hard', () => {
  const c = new DifficultyController(0.5);
  assert.equal(c.update(metrics(0.93)).change, 'same');
  assert.equal(c.update(metrics(0.99)).change, 'harder');
  const before = c.level;
  assert.equal(c.update(metrics(0.8)).change, 'easier');
  const one = before - c.level;
  const two = c.level; c.update(metrics(0.8));
  assert.ok(two - c.level > one, 'a second failure in a row should drop difficulty harder');
  const lo = new DifficultyController(0.1); for (let i = 0; i < 10; i++) lo.update(metrics(0.5));
  assert.ok(lo.level >= 0.05);
  const hi = new DifficultyController(0.9); for (let i = 0; i < 30; i++) hi.update(metrics(1));
  assert.ok(hi.level <= 0.95);
});

test('fatigue and live pacing hints', () => {
  const c = new DifficultyController();
  [[60, 0.97], [56, 0.95], [50, 0.92]].forEach(([w, a]) => c.update(metrics(a!, w!)));
  assert.equal(c.fatigueSuggested(10), true);
  assert.equal(new DifficultyController().fatigueSuggested(26), true);
  assert.equal(new DifficultyController().fatigueSuggested(8), false);

  const s = new TypingSession('the quick brown fox jumps');
  let t = 1000;
  for (const ch of 'the qxxxx bxxwn') { s.keyDown({ key: ch, code: QWERTY.byChar.get(ch)?.key.code ?? 'KeyA', t }); t += 180; }
  assert.equal(DifficultyController.live(s, 200), 'slow');
  const f = new TypingSession('the quick brown fox jumps');
  t = 1000;
  for (const ch of 'the quick brown') { f.keyDown({ key: ch, code: QWERTY.byChar.get(ch)?.key.code ?? 'KeyA', t }); t += 90; }
  assert.equal(DifficultyController.live(f, 200), 'fast');
});

/* ------------------------------ planner / runner ------------------------------ */
test('time budgets add up and idle phases hand their time on', () => {
  const sum = (b: Record<Phase, number>) => Object.values(b).reduce((s, v) => s + v, 0);
  assert.ok(Math.abs(sum(phaseBudgets(20, true, true)) - 20) < 1e-9);
  const noReview = phaseBudgets(20, false, true);
  assert.equal(noReview.review, 0);
  assert.ok(noReview.weakness > phaseBudgets(20, true, true).weakness);
  assert.ok(Math.abs(sum(phaseBudgets(20, false, false)) - 20) < 1e-9);
});

test('a cold-start session works: warm-up on the home row, sensible length, every exercise explained', () => {
  const m = new LearnerModel(0);
  const { runner, exercises } = runDay(m, DEFAULT_PREFS, clean, 11, 1e9);
  assert.equal(exercises[0]!.phase, 'warmup');
  assert.equal(exercises[0]!.lesson, 'warmup');
  const mins = runner.summary().minutes;
  assert.ok(mins >= 11 && mins <= 20, `session took ${mins} min`);
  const order: Phase[] = ['warmup', 'weakness', 'review', 'new', 'real', 'cooldown'];
  const idx = exercises.map((e) => order.indexOf(e.phase));
  assert.deepEqual(idx, [...idx].sort((a, b) => a - b), 'phases must run in order');
  assert.ok(exercises.filter((e) => e.phase === 'warmup').length <= 2 && exercises.filter((e) => e.phase === 'cooldown').length <= 2);
  for (const e of exercises) {
    assert.ok(e.text.length >= 10 && [...e.text].every((c) => QWERTY.byChar.has(c)), `${e.lesson}: ${e.text}`);
    assert.ok(e.why.length >= 1 && e.title.length > 0 && e.estSeconds > 0);
  }
  assert.ok(m.sessions === exercises.length);
});

test('next() repeats the same exercise until it is completed; bad submissions are rejected', () => {
  const rng = mulberry32(4);
  const r = new SessionRunner(new LearnerModel(0), DEFAULT_PREFS, { rng, now: () => 1e9 });
  const ex = r.next()!;
  assert.equal(r.next(), ex);
  const partial = new TypingSession(ex.text);
  partial.keyDown({ key: ex.text[0]!, code: 'KeyA', t: 1 });
  assert.equal(r.complete(partial).accepted, false);
  const bot = new TypingSession(ex.text);
  bot.keyDown({ key: 'a', code: 'KeyA', t: 1, trusted: false });
  assert.equal(r.complete(bot).accepted, false);
  assert.equal(r.next(), ex);
  assert.equal(r.complete(typeText(ex.text, clean, rng)).accepted, true);
  assert.notEqual(r.next(), ex);
});

test('reviews appear once spaced-repetition intervals have elapsed', () => {
  const m = new LearnerModel(0);
  const day1 = runDay(m, DEFAULT_PREFS, clean, 21, 1e9);
  assert.equal(day1.exercises.filter((e) => e.phase === 'review').length, 0);
  const day2 = runDay(m, DEFAULT_PREFS, clean, 22, 1e9 + 2 * DAY);
  const reviews = day2.exercises.filter((e) => e.phase === 'review');
  assert.ok(reviews.length >= 1, 'no reviews on day 2');
  assert.ok(reviews[0]!.why[0]!.includes('due'));
});

test('difficulty follows performance: sloppy typing eases off, clean typing pushes up', () => {
  const a = runDay(new LearnerModel(0), DEFAULT_PREFS, sloppy, 31, 1e9).runner.summary();
  const b = runDay(new LearnerModel(0), DEFAULT_PREFS, clean, 31, 1e9).runner.summary();
  assert.ok(a.level < 0.4, `sloppy level ${a.level}`);
  assert.ok(b.level > 0.5, `clean level ${b.level}`);
  assert.ok(a.avgAccuracy < b.avgAccuracy);
});

test('the plan targets what the user is actually weak at (slow pinky, th slips)', () => {
  const m = train(weak, 14);
  const { exercises } = runDay(m, DEFAULT_PREFS, weak, 41, 1e9 + DAY);
  const wk = exercises.filter((e) => e.phase === 'weakness');
  const l5 = wk.filter((e) => e.targets.some((t) => ['key:a', 'key:q', 'key:z'].includes(t)) || e.text.match(/q/) );
  const th = wk.filter((e) => e.targets.some((t) => t.includes('th') || t === 'word:the' || t === 'key:t' || t === 'key:h'));
  assert.ok(wk.length >= 4);
  assert.ok(l5.length + th.length >= wk.length * 0.5, `L5 ${l5.length} + th ${th.length} of ${wk.length}`);
});

test('goals and focus areas steer the weakness work', () => {
  const m = train(clean, 14);
  const lessons = (prefs: PlanPrefs, seed: number) => runDay(structuredClone(m) as LearnerModel & object as never, prefs, clean, seed, 1e9 + DAY).exercises.filter((e) => e.phase === 'weakness').map((e) => e.lesson);
  void lessons;
  // Run on separate copies so the runs do not influence each other.
  const copy = () => LearnerModel.fromJSON(JSON.parse(JSON.stringify(m.toJSON())));
  const speedy = runDay(copy(), { dailyMinutes: 15, goal: { wpm: 300, accuracy: 0.5 }, focus: [] }, clean, 51, 1e9 + DAY).exercises.filter((e) => e.phase === 'weakness').map((e) => e.lesson);
  const careful = runDay(copy(), { dailyMinutes: 15, goal: { wpm: 5, accuracy: 0.9999 }, focus: [] }, clean, 51, 1e9 + DAY).exercises.filter((e) => e.phase === 'weakness').map((e) => e.lesson);
  assert.ok(speedy.some((l) => l === 'speed' || l === 'rhythm'), speedy.join(','));
  assert.ok(!careful.includes('speed') && !careful.includes('rhythm'), careful.join(','));
  assert.ok(careful.includes('accuracy') || careful.includes('error-correction') || careful.includes('bigram'), careful.join(','));
});

test('a focus on numbers brings number drills into the plan', () => {
  const numberTexts = ['2024-03-15 and 1999-12-31', '$45.99 + 12% = 57', '(555) 123-4567', '5 * 6 = 30 and 8 / 2 = 4', 'room 204, floor 3, 15 min'];
  const m = new LearnerModel(0);
  const rng = mulberry32(6);
  for (let i = 0; i < 12; i++) m.ingestSession(typeText(numberTexts[i % 5]!, { baseMs: 200, jitter: 0.2, baseErr: 0.05 }, rng), { now: i });
  for (let i = 0; i < 6; i++) m.ingestSession(typeText(CORPUS[i % 6]!, clean, rng), { now: 100 + i });
  const { exercises } = runDay(m, { dailyMinutes: 20, goal: null, focus: ['numbers'] }, clean, 61, 1e9 + DAY);
  assert.ok(exercises.some((e) => e.phase === 'weakness' && e.lesson === 'numbers'), exercises.filter((e) => e.phase === 'weakness').map((e) => e.lesson).join(','));
});

test('the plan preview explains itself and matches the budget', () => {
  const m = train(weak, 14);
  const r = new SessionRunner(m, { ...DEFAULT_PREFS, dailyMinutes: 20 }, { rng: mulberry32(1), now: () => 1e9 });
  const p = r.planPreview();
  assert.ok(p.every((b) => b.why.length >= 1 && b.title.length > 0 && b.minutes > 0));
  assert.ok(Math.abs(p.reduce((s, b) => s + b.minutes, 0) - 20) < 0.6);
  assert.ok(p.some((b) => b.phase === 'weakness'));
});

test('over several days the typist improves and the course advances', () => {
  const rng = mulberry32(77);
  const m = new LearnerModel(0);
  for (let i = 0; i < 4; i++) m.ingestSession(typeText(CORPUS[i % 6]!, weak, rng), { now: i });
  const before = { l5: m.estimate(m.items.get('finger:L5')!).ms, done: computeGraph(m).filter((i) => i.status === 'completed').length };
  let ty = weak;
  for (let day = 1; day <= 5; day++) {
    ty = { ...ty, fingerMult: { L5: Math.max(1.0, 1.9 - day * 0.18) }, fingerErr: { L5: Math.max(0.01, 0.1 - day * 0.02) }, transpose: {} };
    runDay(m, DEFAULT_PREFS, ty, 80 + day, 1e9 + day * DAY);
  }
  const after = { l5: m.estimate(m.items.get('finger:L5')!).ms, done: computeGraph(m).filter((i) => i.status === 'completed').length };
  assert.ok(after.l5 < before.l5 * 0.85, `L5 ${before.l5} -> ${after.l5}`);
  assert.ok(after.done > before.done, `completed nodes ${before.done} -> ${after.done}`);
});
