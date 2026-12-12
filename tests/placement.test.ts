import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LearnerModel } from '../src/model/learner.ts';
import { PlacementEngine, infoPerKey } from '../src/placement/engine.ts';
import { coverageOf } from '../src/placement/coverage.ts';
import { extractObservations } from '../src/model/items.ts';
import { keyHeat, tierFor, provisionalRating } from '../src/placement/report.ts';
import { QWERTY } from '../src/input/layouts.ts';
import { TypingSession } from '../src/input/session.ts';
import { MemoryKV } from '../src/storage/kv.ts';
import { ProfileService } from '../src/storage/profiles.ts';
import { mulberry32, typeText, type Typist } from './helpers/sim.ts';

const weak: Typist = { baseMs: 190, jitter: 0.25, fingerMult: { L5: 1.9 }, fingerErr: { L5: 0.08 }, transpose: { th: 0.35 }, baseErr: 0.015 };
const fast: Typist = { baseMs: 110, jitter: 0.12, baseErr: 0.008 };
const clean: Typist = { baseMs: 150, jitter: 0, baseErr: 0 };

function runPlacement(ty: Typist, seed: number, model = new LearnerModel(0), opts: Record<string, unknown> = {}) {
  const rng = mulberry32(seed);
  const e = new PlacementEngine(model, { rng, now: () => 5e6, ...opts });
  let n = 0;
  while (!e.done && n < 80) { e.submit(typeText(e.current()!.text, ty, rng)); n++; }
  return { e, model, n };
}

test('coverageOf agrees with what a perfect session actually exercises', () => {
  for (const text of ['pack my box with five dozen liquor jugs', 'Hello, World! It\'s 5:30 (really).', 'the three bookkeepers']) {
    const s = typeText(text, clean, mulberry32(1));
    const seen = new Set(extractObservations(s, 'x').obs.map((o) => o.id).filter((id) => !id.startsWith('scenario:')));
    assert.deepEqual([...coverageOf(text, QWERTY).keys()].sort(), [...seen].sort(), text);
  }
});

test('information gain favours texts about items the model knows little about', () => {
  const m = new LearnerModel(0);
  const rng = mulberry32(2);
  for (let i = 0; i < 10; i++) m.ingestSession(typeText('asdf jkl; fjfj dkdk slsl a;a;', clean, rng), { now: i });
  const known = 'asdf jkl; fjfj dkdk';
  const fresh = 'quiz pizza vex zany';
  const ik = (t: string) => infoPerKey(m, coverageOf(t), t.length);
  assert.ok(ik(fresh) > ik(known) * 2, `fresh ${ik(fresh)} vs known ${ik(known)}`);
});

test('full adaptive placement: bounded length, covers the stages, and finds the weak finger', () => {
  const { e, n } = runPlacement(weak, 21);
  assert.ok(e.done);
  assert.ok(n >= 20 && n <= 40, `used ${n} items`);
  const stages = new Set(e.results.map((r) => r.stage));
  for (const id of [1, 2, 3, 4, 5, 6, 7, 9, 10]) assert.ok(stages.has(id as never), `stage ${id} missing`);
  assert.ok(!stages.has(8 as never), 'optional code stage should not run by default');

  const r = e.report();
  const l5 = r.fingers.find((f) => f.finger === 'L5')!;
  const r2 = r.fingers.find((f) => f.finger === 'R2')!;
  assert.ok(l5.ms! > r2.ms! * 1.4, `L5 ${l5.ms} vs R2 ${r2.ms}`);
  assert.ok(r.patterns.some((p) => p.name.toLowerCase().includes('left pinky')), r.patterns.map((p) => p.name).join(' | '));
  assert.ok(r.weakest.length >= 3 && r.weakest.every((w) => w.why.length >= 3));
  assert.ok(r.keys.some((k) => k.level === 'weak') && r.keys.some((k) => k.level === 'strong' || k.level === 'good'));
  assert.ok(r.plan.blocks.length >= 3 && r.plan.totalMinutes > 0 && r.plan.days >= 1);
  assert.ok(r.plan.blocks.every((b) => b.why.length >= 1));
  assert.ok(r.rating > 0 && r.tier.length > 0 && r.provisional === true);
});

test('a faster, cleaner typist gets a higher rating and WPM', () => {
  const a = runPlacement(weak, 31).e.report();
  const b = runPlacement(fast, 32).e.report();
  assert.ok(b.wpm.effective > a.wpm.effective * 1.3, `${b.wpm.effective} vs ${a.wpm.effective}`);
  assert.ok(b.rating > a.rating);
  assert.ok(b.wpm.burst > 0 && b.accuracy.slowPass !== null);
});

test('a retake skips areas it is already confident about, but keeps the real-sentence anchor', () => {
  const first = runPlacement(weak, 41);
  const second = runPlacement(weak, 42, first.model);
  assert.ok(second.e.skipped.length >= 1, 'nothing skipped on retake');
  assert.ok(second.n < first.n);
  assert.ok(second.e.results.some((r) => r.stage === 7));
  assert.ok(second.e.skipped.every((s) => s.id !== 7));
});

test('the same item is repeated if the input was automated or unfinished', () => {
  const m = new LearnerModel(0);
  const e = new PlacementEngine(m, { rng: mulberry32(1) });
  const item = e.current()!;
  const bot = new TypingSession(item.text);
  bot.keyDown({ key: 'a', code: 'KeyA', t: 1, trusted: false });
  assert.equal(e.submit(bot).accepted, false);
  const partial = new TypingSession(item.text);
  partial.keyDown({ key: item.text[0]!, code: 'KeyA', t: 1 });
  assert.equal(e.submit(partial).accepted, false);
  assert.equal(e.current()!.text, item.text);
  assert.equal(m.sessions, 0);
});

test('skipping a stage and stopping early both produce a valid report', () => {
  const rng = mulberry32(5);
  const e = new PlacementEngine(new LearnerModel(0), { rng, now: () => 9e6 });
  e.skipStage();
  assert.equal(e.current()!.stage, 2);
  e.submit(typeText(e.current()!.text, fast, rng));
  e.stopNow();
  assert.ok(e.done && e.current() === null);
  const r = e.report();
  assert.equal(r.skipped[0]!.reason, 'Skipped by you');
  assert.equal(r.itemsDone, 1);
});

test('optional code stage and custom text stage appear only when requested', () => {
  const code = new PlacementEngine(new LearnerModel(0), { includeCode: true });
  assert.ok(code.stages.some((s) => s.id === 8 && s.scenario === 'code'));
  const own = new PlacementEngine(new LearnerModel(0), { customText: 'Patients presented with fever and a persistent cough for three days.' });
  assert.ok(own.stages.some((s) => s.id === 8 && s.scenario === 'custom' && s.pool.length >= 1));
  assert.ok(!new PlacementEngine(new LearnerModel(0)).stages.some((s) => s.id === 8));
});

test('progress() is sane and the time estimate shrinks as the test advances', () => {
  const rng = mulberry32(8);
  const e = new PlacementEngine(new LearnerModel(0), { rng });
  const p0 = e.progress();
  assert.ok(p0.stageNumber === 1 && p0.stageCount >= 9 && p0.secondsLeftEstimate > 0);
  for (let i = 0; i < 8; i++) e.submit(typeText(e.current()!.text, fast, rng));
  const p1 = e.progress();
  assert.ok(p1.itemsDone === 8 && p1.itemsLeftEstimate < p0.itemsLeftEstimate && p1.stageNumber <= p1.stageCount);
});

test('keyHeat grades keys relative to the user, and unseen keys are unknown', () => {
  const { model } = runPlacement(weak, 51);
  const heat = keyHeat(model, QWERTY);
  const get = (c: string) => heat.find((k) => k.char === c)!;
  assert.equal(get('a').level, 'weak');
  assert.ok(['strong', 'good', 'ok'].includes(get('i').level), `i is ${get('i').level}`);
  assert.equal(heat.find((k) => k.code === 'Space')!.width, 6);
  assert.equal(keyHeat(new LearnerModel(0), QWERTY).every((k) => k.level === 'unknown'), true);
});

test('tiers and provisional rating are monotonic', () => {
  assert.equal(tierFor(provisionalRating(10)).startsWith('Novice'), true);
  assert.equal(tierFor(3000), 'Grandmaster');
  const wpms = [10, 25, 40, 60, 80, 100];
  const ratings = wpms.map(provisionalRating);
  assert.deepEqual([...ratings].sort((a, b) => a - b), ratings);
  assert.notEqual(tierFor(ratings[1]!), tierFor(ratings[5]!));
});

test('layout choice and placement result persist per profile and survive export/import', async () => {
  const svc = new ProfileService(new MemoryKV());
  const p = await svc.init();
  assert.equal(await svc.getLayoutId(p.id), null);
  await svc.setLayoutId(p.id, 'dvorak');
  const { e } = runPlacement(fast, 61);
  await svc.savePlacement(p.id, { t: 1, report: e.report() });
  const dump = JSON.parse(JSON.stringify(await svc.exportAll()));

  const other = new ProfileService(new MemoryKV());
  await other.init();
  await other.importAll(dump);
  const imported = (await other.listProfiles()).find((x) => x.id === p.id)!;
  assert.equal(await other.getLayoutId(imported.id), 'dvorak');
  assert.ok((await other.getPlacement(imported.id))!.report.rating > 0);

  await svc.deleteProfile(p.id);
  assert.equal(await svc.getLayoutId(p.id), null);
  assert.equal(await svc.getPlacement(p.id), null);
});
