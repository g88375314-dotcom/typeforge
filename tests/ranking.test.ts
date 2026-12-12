import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSession } from '../src/ranking/anticheat.ts';
import { RD_MAX, RD_MIN, difficultyFactor, fromRating, levelFloor, levelForRating, levelName, performance, sessionXp, stepLevel, toRating, updateRating, xpForLevel, xpLevel, SUSTAIN } from '../src/ranking/rating.ts';
import { addDays, dayKey, longestStreak, newRankingState, sanitizeRanking, streakCount, weekStart, type RankingState } from '../src/ranking/state.ts';
import { initFromPlacement, recordSession, skillView, summarize, longestCleanRun, type SessionInput } from '../src/ranking/engine.ts';
import { ACHIEVEMENTS } from '../src/ranking/achievements.ts';
import { botGhost, ghostFromKeystrokes, pickGhosts, raceOutcome } from '../src/ranking/ghost.ts';
import { buildBoards } from '../src/ranking/leaderboard.ts';
import { drawCard, type Ctx2D } from '../src/ranking/card.ts';
import { RankingService } from '../src/ranking/service.ts';
import { TypingSession } from '../src/input/session.ts';
import { LearnerModel } from '../src/model/learner.ts';
import { MemoryKV } from '../src/storage/kv.ts';
import { ProfileService } from '../src/storage/profiles.ts';
import { generate, normText } from '../src/generator/generate.ts';
import { Targets } from '../src/generator/targets.ts';
import { QUOTES, SENTENCES, TEMPLATES } from '../src/data/corpus.ts';
import { CORPUS, mulberry32, typeText, type Typist } from './helpers/sim.ts';

const human: Typist = { baseMs: 190, jitter: 0.3, baseErr: 0.03 };
const TEXT = `${CORPUS[1]} ${CORPUS[2]}`;
const T0 = new Date(2026, 10, 2, 10, 0, 0).getTime();          // a Monday
const DAY = 86_400_000;

function mk(ty: Typist, seed: number, text = TEXT) {
  const s = typeText(text, ty, mulberry32(seed));
  return { metrics: s.metrics(), keystrokes: s.keystrokes, expected: s.expected, typed: s.typed, blockedSynthetic: 0 };
}
const input = (over: Partial<SessionInput> = {}, seed = 1): SessionInput => ({ t: T0, kind: 'exercise', scenario: 'prose', rated: true, dailyGoalMinutes: 15, ...mk(human, seed), ...over });
const withMetrics = (o: Partial<SessionInput['metrics']>, seed = 1): Partial<SessionInput> => { const b = mk(human, seed); return { ...b, metrics: { ...b.metrics, ...o } }; };
const near = (a: number, b: number, tol: number, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} expected ~${b}, got ${a}`);

/* ------------------------------ anti-cheat ------------------------------ */
test('anti-cheat: a normal human run passes', () => {
  const b = mk(human, 3);
  assert.deepEqual(checkSession(b), []);
});
test('anti-cheat: automated events, impossible speed, machine-regular timing, paste-like bursts and missing key-ups are flagged', () => {
  assert.ok(checkSession({ ...mk(human, 1), blockedSynthetic: 3 }).some((f) => f.code === 'synthetic'));
  assert.ok(checkSession(mk({ baseMs: 30, jitter: 0.2 }, 2)).some((f) => f.code === 'impossible-speed'));
  assert.ok(checkSession(mk({ baseMs: 150, jitter: 0, baseErr: 0 }, 3)).some((f) => f.code === 'uniform-timing'));
  assert.ok(checkSession(mk({ baseMs: 1.5, jitter: 0.5 }, 4)).some((f) => f.code === 'paste-like'));
  const s = new TypingSession(TEXT);
  let t = 1000; const rng = mulberry32(5);
  for (const ch of TEXT) { s.keyDown({ key: ch, code: ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}`, t }); t += 120 + rng() * 120; }
  assert.ok(checkSession({ keystrokes: s.keystrokes, metrics: s.metrics(), blockedSynthetic: 0 }).some((f) => f.code === 'no-keyup'));
});

/* ------------------------------ rating math ------------------------------ */
test('rating: easy text cannot inflate it, hard text is worth more, consistency helps, sloppiness hurts', () => {
  const m = { effectiveWpm: 60, consistency: 70, errorsPer100: 3, keystrokes: 200 };
  assert.ok(difficultyFactor(0) > difficultyFactor(1));
  assert.ok(performance(m, 0.1).rating < performance(m, 0.9).rating);
  assert.ok(performance({ ...m, consistency: 95 }, 0.5).rating > performance({ ...m, consistency: 30 }, 0.5).rating);
  assert.ok(performance({ ...m, errorsPer100: 25 }, 0.5).rating < performance(m, 0.5).rating);
  assert.ok(performance({ ...m, keystrokes: 600 }, 0.5).sigma < performance({ ...m, keystrokes: 40 }, 0.5).sigma);
  near(fromRating(toRating(57)), 57, 1e-9);
});
test('rating: updates move toward performance, deviation shrinks with data and grows when idle, outliers are limited', () => {
  const p = { rating: 1800, sigma: 130 };
  const a = updateRating(1500, 200, p, 0);
  assert.ok(a.rating > 1500 && a.rating < 1800 && a.rd < 200);
  const idle = updateRating(1500, 60, { rating: 1500, sigma: 130 }, 60);
  assert.ok(idle.rd > updateRating(1500, 60, { rating: 1500, sigma: 130 }, 0).rd);
  const outlier = updateRating(1500, 50, { rating: 4000, sigma: 130 }, 0);
  assert.ok(outlier.rating - 1500 < 150, `one lucky run moved rating by ${outlier.rating - 1500}`);
  let r = 1000, rd = 250;
  for (let i = 0; i < 30; i++) ({ rating: r, rd } = updateRating(r, rd, { rating: toRating(60), sigma: 130 }, 0));
  near(r, toRating(60), 60, 'convergence');
  assert.ok(rd >= RD_MIN && rd <= RD_MAX && rd < 100);
});

/* ------------------------------ tiers and levels ------------------------------ */
test('levels: 16-step ladder with named tiers and divisions', () => {
  assert.equal(levelName(0), 'Novice III'); assert.equal(levelName(2), 'Novice I'); assert.equal(levelName(3), 'Apprentice III');
  assert.equal(levelName(6), 'Skilled III'); assert.equal(levelName(14), 'Master I'); assert.equal(levelName(15), 'Grandmaster');
  for (let L = 0; L <= 15; L++) { assert.equal(levelForRating(levelFloor(L)), L); if (L) assert.ok(levelFloor(L) > levelFloor(L - 1)); }
  assert.equal(levelForRating(-50), 0); assert.equal(levelForRating(9999), 15);
});
test('levels: promotion needs several sessions in a row; one lucky run is never enough; demotion has hysteresis', () => {
  let s = { level: 3, promo: 0, demo: 0 };
  for (let i = 0; i < SUSTAIN - 1; i++) s = stepLevel(s, 1300, 60);
  assert.equal(s.level, 3);
  s = stepLevel(s, 950, 60);                                   // a dip resets the count
  assert.equal(s.promo, 0);
  for (let i = 0; i < SUSTAIN; i++) s = stepLevel(s, 1300, 60);
  assert.equal(s.level, 4);
  let d = { level: 4, promo: 0, demo: 0 };
  for (let i = 0; i < SUSTAIN - 1; i++) d = stepLevel(d, 900, 60);
  assert.equal(d.level, 4);
  d = stepLevel(d, 900, 60);
  assert.equal(d.level, 3);
  assert.equal(stepLevel({ level: 0, promo: 0, demo: 4 }, 0, 60).level, 0);
  assert.equal(stepLevel({ level: 15, promo: 4, demo: 0 }, 9999, 40).level, 15);
});

/* ------------------------------ XP ------------------------------ */
test('XP rewards accuracy, difficulty and streaks; XP levels are consistent', () => {
  const base = { keystrokes: 200, rawAccuracy: 0.96 };
  assert.ok(sessionXp({ ...base, rawAccuracy: 0.99 }, 0.5, 0) > sessionXp({ ...base, rawAccuracy: 0.82 }, 0.5, 0));
  assert.ok(sessionXp(base, 0.9, 0) > sessionXp(base, 0.1, 0));
  assert.ok(sessionXp(base, 0.5, 6) > sessionXp(base, 0.5, 0));
  for (let n = 1; n <= 20; n++) assert.equal(xpLevel(xpForLevel(n)), n);
});

/* ------------------------------ state, calendar, sanitising ------------------------------ */
test('calendar helpers: days, weeks and streaks', () => {
  assert.equal(dayKey(T0), '2026-11-02');
  assert.equal(addDays('2026-11-30', 1), '2026-12-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(weekStart('2026-11-05'), '2026-11-02');            // Thursday -> Monday
  assert.equal(weekStart('2026-11-08'), '2026-11-02');            // Sunday -> Monday
  const d = (k: string, m = 5) => [k, { minutes: m, keystrokes: 100, sessions: 1, xp: 5 }] as const;
  const days = Object.fromEntries([d('2026-11-01'), d('2026-11-02'), d('2026-11-03'), d('2026-11-05'), d('2026-11-06', 1)]);
  assert.equal(streakCount(days, '2026-11-03'), 3);
  assert.equal(streakCount(days, '2026-11-04'), 3, 'a streak survives until the end of the next day');
  assert.equal(streakCount(days, '2026-11-06'), 1, 'under 3 minutes does not count');
  assert.equal(streakCount(days, '2026-11-09'), 0);
  assert.equal(longestStreak(days), 3);
});
test('state from storage is untrusted: garbage becomes defaults, numbers are clamped', () => {
  assert.deepEqual(sanitizeRanking(undefined), newRankingState());
  assert.deepEqual(sanitizeRanking('x'), newRankingState());
  const s = sanitizeRanking({ rating: 99999, rd: 1, level: 99, xp: -5, days: { bad: { minutes: 1 }, '2026-11-02': { minutes: 9999, keystrokes: 'x' } }, achievements: { a: 1, b: 'no' }, skills: { accuracy: 500, speed: 'fast' }, history: [{ t: 1, rating: 1, rd: 1 }, 'junk'] });
  assert.equal(s.rating, 4000); assert.equal(s.rd, 30); assert.equal(s.level, 15); assert.equal(s.xp, 0);
  assert.deepEqual(Object.keys(s.days), ['2026-11-02']); assert.equal(s.days['2026-11-02']!.minutes, 1440); assert.equal(s.days['2026-11-02']!.keystrokes, 0);
  assert.deepEqual(s.achievements, { a: 1 }); assert.equal(s.skills.accuracy, 100); assert.equal(s.skills.speed, null); assert.equal(s.history.length, 1);
});

/* ------------------------------ the engine ------------------------------ */
test('first counted session initialises rating, level, XP and the first achievement', () => {
  const r = recordSession(newRankingState(), input());
  assert.ok(r.counted && r.state.initialised && r.state.sessions === 1);
  assert.equal(r.state.level, levelForRating(r.state.rating));
  assert.ok(r.xpGained > 10 && r.state.achievements['first-steps']);
  assert.ok(r.events.some((e) => e.type === 'xp') && r.events.some((e) => e.type === 'achievement'));
  assert.equal(r.state.history.length, 1);
});
test('later sessions refine the rating and shrink the deviation', () => {
  let s = recordSession(newRankingState(), input({}, 1)).state;
  const rd0 = s.rd;
  for (let i = 2; i <= 8; i++) s = recordSession(s, input({ t: T0 + i * 60_000 }, i)).state;
  assert.ok(s.rd < rd0 && s.sessions === 8);
  near(s.rating, toRating(mk(human, 1).metrics.effectiveWpm), 400, 'rating tracks typing');
});
test('flagged sessions are shown but never counted', () => {
  const s0 = recordSession(newRankingState(), input({}, 1)).state;
  const r = recordSession(s0, input({ blockedSynthetic: 2, t: T0 + 5000 }));
  assert.equal(r.counted, false);
  assert.equal(r.state.sessions, s0.sessions); assert.equal(r.state.xp, s0.xp); assert.equal(r.state.rating, s0.rating);
  assert.equal(r.state.flagged, 1);
  assert.ok(r.events[0]!.message.startsWith('Not counted'));
  const tiny = recordSession(s0, input({ metrics: { ...mk(human, 1).metrics, keystrokes: 4 } }));
  assert.equal(tiny.counted, false);
});
test('unrated lessons (speed locked / zen) earn XP and accuracy skill but leave the speed rating alone', () => {
  const r = recordSession(newRankingState(), input({ rated: false }));
  assert.ok(r.counted && r.xpGained > 0);
  assert.equal(r.state.initialised, false);
  assert.ok(r.state.skills.accuracy !== null && r.state.skills.speed === null);
  assert.equal(r.state.pbs.netWpm, undefined);
});
test('personal bests: the first is silent, a faster run announces a new one', () => {
  const a = recordSession(newRankingState(), input({ ...withMetrics({ netWpm: 40, effectiveWpm: 38, keystrokes: 100 }) }));
  assert.equal(a.state.pbs.netWpm!.value, 40);
  assert.ok(!a.events.some((e) => e.type === 'pb'));
  const b = recordSession(a.state, input({ t: T0 + 1000, ...withMetrics({ netWpm: 55, effectiveWpm: 50, keystrokes: 100 }, 2) }));
  assert.equal(b.state.pbs.netWpm!.value, 55);
  assert.ok(b.events.some((e) => e.type === 'pb' && e.message.includes('speed')));
  const c = recordSession(b.state, input({ t: T0 + 2000, ...withMetrics({ netWpm: 30 }, 3) }));
  assert.equal(c.state.pbs.netWpm!.value, 55);
});
test('daily goal, weekly goal and streak achievements fire once', () => {
  const longDay = (day: number, seed: number) => input({ t: T0 + day * DAY, ...withMetrics({ durationMs: 16 * 60_000 }, seed) });
  let s = newRankingState();
  let weekly = 0, daily = 0;
  for (let day = 0; day < 5; day++) {
    const r = recordSession(s, longDay(day, day + 1));
    s = r.state;
    daily += r.events.filter((e) => e.type === 'daily-goal').length;
    weekly += r.events.filter((e) => e.type === 'weekly-goal').length;
  }
  assert.equal(daily, 5); assert.equal(weekly, 1);
  assert.ok(s.achievements['week-warrior'] && s.achievements['goal-getter'] && s.achievements['streak-3']);
  assert.equal(summarize(s, T0 + 4 * DAY, 15).streak, 5);
  const again = recordSession(s, longDay(4, 9));
  assert.equal(again.events.filter((e) => e.type === 'daily-goal').length, 0, 'the daily goal is only awarded once per day');
});
test('speed, accuracy and race achievements', () => {
  const r = recordSession(newRankingState(), input({ race: { won: true }, ...withMetrics({ netWpm: 65, effectiveWpm: 60, rawAccuracy: 0.985, keystrokes: 120, errors: 0 }) }));
  for (const id of ['speed-40', 'speed-60', 'sharpshooter', 'flawless', 'ghost-buster']) assert.ok(r.state.achievements[id], id);
  assert.ok(!r.state.achievements['speed-80']);
  assert.equal(r.state.races.won, 1);
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length);
});
test('a sustained climb earns a promotion; the promotion is announced once', () => {
  let s: RankingState = { ...newRankingState(), initialised: true, rating: 1450, rd: 50, level: 3, lastT: T0 };
  const ups: number[] = [];
  for (let i = 1; i <= 6; i++) {
    const r = recordSession(s, input({ t: T0 + i * 60_000, ...withMetrics({ effectiveWpm: fromRating(1500), consistency: 80, errorsPer100: 3 }, i) }));
    s = r.state;
    if (r.events.some((e) => e.type === 'level-up')) ups.push(i);
  }
  assert.deepEqual(ups, [SUSTAIN]);
  assert.equal(s.level, 4);
  assert.ok(s.achievements['rank-up']);
});
test('placement sets the starting rating, level and a one-time achievement', () => {
  const r = initFromPlacement(newRankingState(), 1500, T0);
  assert.equal(r.state.rating, 1500); assert.equal(r.state.level, levelForRating(1500)); assert.ok(r.state.initialised && r.state.achievements.placed);
  assert.equal(r.xpGained, 100);
  assert.equal(initFromPlacement(r.state, 1600, T0 + 1).xpGained, 0);
});
test('skills radar: model-derived axes stay empty until the user practises them', () => {
  assert.deepEqual(skillView(newRankingState(), new LearnerModel(0)), { accuracy: null, speed: null, rhythm: null, endurance: null, symbols: null, numbers: null, code: null });
  const m = new LearnerModel(0); const rng = mulberry32(2);
  for (let i = 0; i < 8; i++) m.ingestSession(typeText('2024-03-15 and (555) 123-4567 costs $45.99', { baseMs: 200, jitter: 0.2, baseErr: 0.01 }, rng), { now: i });
  const v = skillView(newRankingState(), m);
  assert.ok(v.numbers !== null && v.numbers > 40 && v.symbols !== null);
  assert.equal(longestCleanRun(mk(human, 1).keystrokes) > 5, true);
});

/* ------------------------------ ghosts and bots ------------------------------ */
test('ghost from a stored run replays the timeline and finishes with the text', () => {
  const b = mk({ baseMs: 180, jitter: 0.3, baseErr: 0.05, correctProb: 1 }, 7);
  const g = ghostFromKeystrokes('me', b.expected, b.keystrokes)!;
  assert.ok(g.positionAt(0) >= 1 && g.positionAt(-5) === 0);
  assert.equal(g.positionAt(g.finishMs + 1000), b.expected.length);
  let dips = 0, prev = 0;
  for (let t = 0; t <= g.finishMs; t += 50) { const p = g.positionAt(t); if (p < prev) dips++; prev = p; }
  assert.ok(dips > 0, 'a corrected mistake should show as a small step back');
  near(g.wpm, b.metrics.grossWpm, b.metrics.grossWpm * 0.15);
  const partial = typeText(TEXT, human, mulberry32(3)); partial.keystrokes.length = 10;
  assert.equal(ghostFromKeystrokes('x', TEXT, partial.keystrokes, 10), null);
});
test('bot ghost is calibrated to the chosen WPM, monotonic, deterministic, and varied by seed', () => {
  const g = botGhost(TEXT, 60, mulberry32(1));
  near(g.finishMs, ((TEXT.length - 1) * 12000) / 60, 2);
  let prev = 0;
  for (let t = 0; t <= g.finishMs; t += 40) { const p = g.positionAt(t); assert.ok(p >= prev); prev = p; }
  assert.equal(g.positionAt(g.finishMs), TEXT.length);
  assert.equal(botGhost(TEXT, 60, mulberry32(1)).positionAt(5000), g.positionAt(5000));
  assert.notEqual(botGhost(TEXT, 60, mulberry32(2)).positionAt(5000) + botGhost(TEXT, 60, mulberry32(3)).positionAt(9000), 2 * g.positionAt(7000) - 99);
  assert.ok(botGhost(TEXT, 100, mulberry32(1)).finishMs < g.finishMs);
});
test('race outcome: finish first with 90% accuracy to win', () => {
  const g = botGhost(TEXT, 60, mulberry32(1));
  assert.equal(raceOutcome({ finished: true, finishMs: g.finishMs - 2000, netAccuracy: 0.97 }, g).won, true);
  assert.equal(raceOutcome({ finished: true, finishMs: g.finishMs + 500, netAccuracy: 0.99 }, g).won, false);
  const sloppy = raceOutcome({ finished: true, finishMs: g.finishMs - 2000, netAccuracy: 0.8 }, g);
  assert.equal(sloppy.won, false); assert.ok(sloppy.reason.includes('90%'));
  assert.equal(raceOutcome({ finished: false, finishMs: 0, netAccuracy: 1 }, g).won, false);
});
test('ghost picking: best run by effective speed, last run by time, flagged runs excluded', () => {
  const rec = (seed: number, ty: Typist, t: number) => { const b = mk(ty, seed); return { t, scenario: 'prose', ...b }; };
  const slow = rec(1, { baseMs: 260, jitter: 0.3, baseErr: 0.02 }, 100), quick = rec(2, { baseMs: 140, jitter: 0.3, baseErr: 0.02 }, 200), bot = rec(3, { baseMs: 80, jitter: 0, baseErr: 0 }, 300);
  const { best, last } = pickGhosts([slow, quick, bot]);
  assert.ok(best && best.wpm > 60 && best.wpm < 120, `best ${best?.wpm}`);
  assert.ok(last && Math.abs(last.wpm - quick.metrics.grossWpm) < 8);
  assert.deepEqual(pickGhosts([]), { best: null, last: null });
});

/* ------------------------------ leaderboard and card ------------------------------ */
test('local leaderboards rank the profiles on this device', () => {
  const mkState = (rating: number, wpm: number, xp: number, streakDays: number): RankingState => {
    const s = { ...newRankingState(), initialised: true, rating, xp, level: levelForRating(rating) };
    if (wpm) s.pbs.netWpm = { value: wpm, t: 1 };
    for (let i = 0; i < streakDays; i++) s.days[addDays('2026-11-02', -i)] = { minutes: 10, keystrokes: 100, sessions: 1, xp: 5 };
    return s;
  };
  const boards = buildBoards([{ id: 'a', name: 'Ana', state: mkState(1500, 55, 300, 4) }, { id: 'b', name: 'Bo', state: mkState(1800, 0, 900, 0) }, { id: 'c', name: 'Cy', state: mkState(1200, 70, 100, 9) }], 'a', T0);
  assert.deepEqual(boards.rating.map((r) => r.name), ['Bo', 'Ana', 'Cy']);
  assert.deepEqual(boards.wpm.map((r) => r.name), ['Cy', 'Ana', 'Bo']);
  assert.equal(boards.wpm[2]!.display, '—');
  assert.deepEqual(boards.streak.map((r) => r.value), [9, 4, 0]);
  assert.equal(boards.xp[0]!.name, 'Bo');
  assert.equal(boards.rating.find((r) => r.you)!.name, 'Ana');
});
test('result card draws everything inside the canvas, in both themes', () => {
  for (const theme of ['dark', 'light'] as const) {
    const calls: { t: string; x: number; y: number }[] = [];
    const grads: string[] = [];
    const ctx = { fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: '', globalAlpha: 1,
      fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, arc() {}, closePath() {}, fill() {}, stroke() {},
      fillText(t: string, x: number, y: number) { calls.push({ t, x, y }); },
      createLinearGradient() { return { addColorStop(_o: number, c: string) { grads.push(c); } }; } } as unknown as Ctx2D;
    drawCard(ctx, { heading: 'Personal best', subtitle: 'Zeeshan · 2 Nov 2026', big: '72', bigLabel: 'WPM', tier: 'Skilled II', rating: 'Rating 1420', stats: [{ label: 'Accuracy', value: '97.4%' }, { label: 'Effective', value: '69' }, { label: 'Streak', value: '5 days' }], footer: 'TypeForge · all data stays on this device', theme });
    const texts = calls.map((c) => c.t);
    for (const s of ['TypeForge', '72', 'WPM', 'Skilled II', 'Rating 1420', 'ACCURACY', '97.4%', 'PERSONAL BEST']) assert.ok(texts.includes(s), `${theme}: missing ${s}`);
    assert.ok(calls.every((c) => c.x >= 0 && c.x <= 1200 && c.y >= 0 && c.y <= 630));
    assert.ok(grads.includes(theme === 'dark' ? '#1B2738' : '#DDE6ED'));
  }
});

/* ------------------------------ storage and service ------------------------------ */
test('ranking persists per profile, survives export/import, and is deleted with the profile', async () => {
  const svc = new ProfileService(new MemoryKV());
  const p = await svc.init();
  const rs = new RankingService(svc);
  const r = await rs.record(p.id, input({}, 4));
  assert.ok(r.counted);
  rs.invalidate();
  assert.equal((await svc.getRanking(p.id)).sessions, 1);
  assert.equal((await rs.get(p.id)).sessions, 1);
  await rs.placement(p.id, 1600, T0);
  const dump = JSON.parse(JSON.stringify(await svc.exportAll()));
  const other = new ProfileService(new MemoryKV());
  await other.init(); await other.importAll(dump);
  assert.equal((await other.getRanking(p.id)).rating, 1600);
  assert.equal((await other.listRankings()).length, 2);
  await svc.deleteProfile(p.id);
  assert.equal((await svc.getRanking(p.id)).sessions, 0);
});
test('recent texts are remembered (capped) per profile', async () => {
  const svc = new ProfileService(new MemoryKV());
  const p = await svc.init();
  for (let i = 0; i < 130; i++) await svc.pushRecent(p.id, `text ${i}`);
  const r = await svc.getRecent(p.id);
  assert.equal(r.length, 120); assert.equal(r[119], 'text 129');
  await svc.deleteProfile(p.id);
  assert.deepEqual(await svc.getRecent(p.id), []);
});

/* ------------------------------ anti-repeat in the offline generator ------------------------------ */
test('offline content: bigger bank, and recently shown sentences/quotes are not repeated', () => {
  assert.ok(SENTENCES.length >= 85 && QUOTES.length >= 30 && TEMPLATES.length >= 16);
  assert.equal(new Set(SENTENCES.map(normText)).size, SENTENCES.length, 'duplicate sentences in the bank');
  const t = Targets.exploration(new LearnerModel(0));
  const avoid = new Set<string>();
  const shown: string[] = [];
  for (let i = 0; i < 60; i++) {
    const g = generate({ mode: 'sentences', targets: t, rng: mulberry32(i + 1), length: 100, difficulty: 0.4, avoid });
    shown.push(g.text);
    avoid.add(normText(g.text));
    for (const s of g.text.split(/(?<=[.!?])\s+/)) avoid.add(normText(s));
  }
  assert.equal(new Set(shown).size, 60, 'a text was repeated');
  const quotes = new Set<string>(); const qa = new Set<string>();
  for (let i = 0; i < QUOTES.length; i++) { const q = generate({ mode: 'quote', targets: t, rng: mulberry32(i + 1), length: 60, difficulty: 0.3, avoid: qa, candidates: 1 }).text; quotes.add(q); qa.add(normText(q)); }
  assert.equal(quotes.size, QUOTES.length, 'quotes repeated before the bank was used up');
});
