import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerBreakdown, frameAt, gapSeries, keyErrorCounts, pairStats, replayFrames, sessionKeyHeat, wpmSeries } from '../src/analytics/session.ts';
import { calendarGrid, dailySeries, forecast, weeklyMinutes, weeklySummary } from '../src/analytics/longterm.ts';
import { FallingGame } from '../src/games/falling.ts';
import { recordGame, recordSession } from '../src/ranking/engine.ts';
import { addDays, newRankingState, sanitizeRanking, type RankingState } from '../src/ranking/state.ts';
import { QWERTY } from '../src/input/layouts.ts';
import { TypingSession } from '../src/input/session.ts';
import { WORDS } from '../src/data/words.ts';
import { languageById } from '../src/data/languages.ts';
import { CORPUS, mulberry32, typeText, type Typist } from './helpers/sim.ts';

const TEXT = `${CORPUS[0]} ${CORPUS[3]}`;
const human: Typist = { baseMs: 180, jitter: 0.3, baseErr: 0.04, correctProb: 0.9 };
const run = (ty: Typist = human, seed = 4, text = TEXT) => typeText(text, ty, mulberry32(seed));

/* ------------------------------ per-session analysis ------------------------------ */
test('WPM over time follows the run and starts at a believable pace', () => {
  const s = run({ baseMs: 150, jitter: 0.2, baseErr: 0.01 });
  const series = wpmSeries(s.keystrokes);
  assert.ok(series.length >= 5 && series.every((p) => p.wpm >= 0 && Number.isFinite(p.wpm)));
  const mean = series.reduce((a, p) => a + p.wpm, 0) / series.length;
  assert.ok(Math.abs(mean - s.metrics().netWpm) < s.metrics().netWpm * 0.3, `series mean ${mean} vs net ${s.metrics().netWpm}`);
  assert.deepEqual(wpmSeries([]), []);
});
test('rhythm gaps leave out pauses and the key after a backspace', () => {
  const s = run();
  const gaps = gapSeries(s.keystrokes);
  assert.ok(gaps.length > 50 && gaps.every((g) => g.gap > 0 && g.gap <= 2000));
  assert.ok(gaps.some((g) => !g.ok), 'wrong keys are marked');
  assert.ok(gaps.length < s.keystrokes.filter((k) => k.kind !== 'backspace').length);
});
test('key and finger breakdowns add up; a slow pinky shows', () => {
  const s = run({ baseMs: 170, jitter: 0.25, fingerMult: { L5: 2.2 }, baseErr: 0.02 }, 6);
  const counts = keyErrorCounts(s.keystrokes);
  const n = [...counts.values()].reduce((a, c) => a + c.n, 0);
  assert.equal(n, s.keystrokes.filter((k) => k.kind !== 'backspace').length);
  const rows = fingerBreakdown(s.keystrokes, QWERTY);
  const l5 = rows.find((r) => r.finger === 'L5')!, r2 = rows.find((r) => r.finger === 'R2')!;
  assert.ok(l5.medianMs! > r2.medianMs! * 1.4, `${l5.medianMs} vs ${r2.medianMs}`);
  assert.ok(rows.every((r) => r.accuracy >= 0 && r.accuracy <= 1));
});
test('pair statistics: slowest and most error-prone letter pairs', () => {
  const s = typeText(`${TEXT} ${TEXT}`, { baseMs: 170, jitter: 0.25, transpose: { th: 0.7 }, baseErr: 0.01 }, mulberry32(9));
  const p = pairStats(s.keystrokes, s.expected);
  assert.ok(p.errorProne.some((r) => r.pair === 'th' || r.pair === 'ht' || r.pair === 'he'), JSON.stringify(p.errorProne));
  assert.ok(p.slowest.length > 0 && p.slowest.every((r, i, a) => i === 0 || a[i - 1]!.medianMs! >= r.medianMs!));
});
test('replay frames reproduce the run, including corrections and stop-on-error', () => {
  const s = run();
  const f = replayFrames(s.expected, s.keystrokes, s.typed.length);
  assert.equal(f[f.length - 1]!.typed, s.typed);
  assert.ok(f.every((x, i) => i === 0 || x.t >= f[i - 1]!.t));
  assert.ok(f.some((x, i) => i > 0 && x.typed.length < f[i - 1]!.typed.length), 'a backspace shortens the text');
  assert.equal(frameAt(f, -5).typed, ''); assert.equal(frameAt(f, 1e9).typed, s.typed);
  const stop = new TypingSession('hello', { errorMode: 'stop' });
  let t = 1000;
  for (const ch of 'hexello') { stop.keyDown({ key: ch, code: `Key${ch.toUpperCase()}`, t }); t += 150; }
  const fs = replayFrames('hello', stop.keystrokes, stop.typed.length);
  assert.equal(fs[fs.length - 1]!.typed, 'hello');
  assert.ok(fs.some((x) => x.wrong));
});
test('session keyboard heat: error keys are weak, clean keys strong, untouched keys unknown', () => {
  const s = run({ baseMs: 170, jitter: 0.25, fingerErr: { L5: 0.5 }, baseErr: 0.005 }, 8, `${TEXT} ${TEXT} ${TEXT}`);
  const heat = sessionKeyHeat(s.keystrokes, QWERTY);
  assert.equal(heat.length, QWERTY.keys.length);
  assert.ok(heat.some((k) => k.level === 'weak') && heat.some((k) => k.level === 'strong'));
  assert.equal(heat.find((k) => k.char === '`')!.level, 'unknown', 'a key that was never needed stays unknown');
  assert.ok(heat.filter((k) => k.level === 'weak').every((k) => k.errRate! > 0));
});

/* ------------------------------ long-term analytics ------------------------------ */
function stateWithDays() {
  let st = newRankingState();
  const today = '2026-11-18';
  const rng = mulberry32(3);
  for (let i = 0; i < 12; i++) {
    const day = addDays(today, -i * 2);
    const s = typeText(TEXT, { baseMs: 170 + i * 4, jitter: 0.3, baseErr: 0.03 }, rng);
    const [y, m, d] = day.split('-').map(Number) as [number, number, number];
    st = recordSession(st, { t: new Date(y, m - 1, d, 12).getTime(), kind: 'exercise', scenario: 'prose', rated: true, metrics: { ...s.metrics(), durationMs: 20 * 60_000 }, keystrokes: s.keystrokes, expected: s.expected, typed: s.typed, blockedSynthetic: 0, dailyGoalMinutes: 15 }).state;
  }
  return { st, today };
}
test('daily series, weekly minutes and the calendar grid agree with the stored days', () => {
  const { st, today } = stateWithDays();
  const daily = dailySeries(st, today, 30);
  assert.equal(daily.length, 30); assert.equal(daily[29]!.key, today);
  assert.ok(daily[29]!.wpm! > 10 && daily[28]!.wpm === null);
  assert.ok(Math.abs(daily.reduce((a, d) => a + d.minutes, 0) - Object.values(st.days).reduce((a, d) => a + d.minutes, 0)) < 1e-6);
  const weeks = weeklyMinutes(st, today, 8);
  assert.equal(weeks.length, 8); assert.ok(weeks.every((w) => w.minutes >= 0) && weeks[7]!.minutes > 0);
  const grid = calendarGrid(st, today, 26, 15);
  assert.equal(grid.length, 26); assert.ok(grid.every((c) => c.length === 7));
  const cells = grid.flat();
  assert.equal(cells.find((c) => c.key === today)!.level, 4);
  assert.equal(cells.find((c) => c.key === addDays(today, -1))!.level, 0);
  assert.ok(cells.filter((c) => c.future).every((c) => c.key > today));
});
test('weekly summary compares this week with last', () => {
  const { st, today } = stateWithDays();
  const w = weeklySummary(st, today);
  assert.ok(w.thisWeek.minutes > 0 && w.thisWeek.avgWpm !== null && w.lastWeek.activeDays >= 1);
  assert.ok(w.streak >= 0);
});
test('forecast: honest about thin data, plateaus and upward trends', () => {
  const rising = Array.from({ length: 20 }, (_, i) => ({ rating: 1000 + i * 12 }));
  const f = forecast(rising, 1400, 2);
  assert.equal(f.status, 'ok');
  assert.equal(f.sessions, Math.ceil((1400 - 1228) / 12), `sessions ${f.sessions}`);
  assert.equal(f.days, Math.ceil(f.sessions! / 2));
  assert.equal(forecast(Array.from({ length: 20 }, () => ({ rating: 1200 })), 1400, 2).status, 'plateau');
  assert.equal(forecast(rising.slice(0, 5), 1400, 2).status, 'insufficient');
  assert.equal(forecast(rising, 1100, 2).status, 'reached');
  assert.equal(forecast(rising, null, 2).status, 'top');
  assert.equal(forecast(Array.from({ length: 20 }, (_, i) => ({ rating: 1500 - i * 5 })), 1600, 2).status, 'plateau');
});

/* ------------------------------ games ------------------------------ */
const game = (mode: 'falling' | 'survival' = 'falling', seed = 3, words = WORDS.slice(0, 300)) => new FallingGame({ mode, words, rng: mulberry32(seed) });
test('falling words: spawns on a schedule, falls, and avoids ambiguous first letters', () => {
  const g = game(); g.start();
  assert.equal(g.state.words.length, 1);
  for (let i = 0; i < 80; i++) g.step(100);                     // 8 seconds
  assert.ok(g.state.words.length >= 2);
  const firsts = g.state.words.map((w) => w.text[0]);
  assert.equal(new Set(firsts).size, firsts.length, 'two visible words start with the same letter');
  assert.ok(g.state.words.every((w) => w.x >= 0.05 && w.x <= 0.95));
  const a = game(); a.start(); const b = game(); b.start();
  for (let i = 0; i < 30; i++) { a.step(100); b.step(100); }
  assert.deepEqual(a.state.words, b.state.words);
});
test('typing: the first key locks the lowest matching word; clearing scores with a combo', () => {
  const g = new FallingGame({ mode: 'falling', words: ['cat', 'dog', 'sun'], rng: mulberry32(1) });
  g.start();
  const w = g.state.words[0]!;
  assert.equal(g.type(w.text[0]!), 'hit');
  assert.equal(g.state.targetId, w.id);
  assert.equal(g.type(w.text[1]!), 'hit');
  assert.equal(g.type(w.text[2]!), 'clear');
  assert.equal(g.state.score, 30); assert.equal(g.state.combo, 1); assert.equal(g.state.wordsCleared, 1);
  g.step(3000);
  const w2 = g.state.words[0]!;
  [...w2.text].forEach((c) => g.type(c));
  assert.equal(g.state.score, 30 + 33, 'the second word is worth 10% more');
  assert.equal(g.state.maxCombo, 2);
});
test('mistakes reset the combo and lower accuracy; a wrong first letter does nothing else', () => {
  const g = new FallingGame({ mode: 'falling', words: ['cat', 'dog'], rng: mulberry32(2) });
  g.start();
  assert.equal(g.type('z'), 'miss'); assert.equal(g.state.targetId, null);
  const w = g.state.words[0]!;
  g.type(w.text[0]!); assert.equal(g.type('z'), 'miss');
  assert.equal(g.state.targetId, w.id, 'the target stays locked after a slip');
  assert.equal(g.state.mistakes, 2);
  assert.ok(g.accuracy < 0.7);
  assert.equal(g.type('ab'), 'none');
});
test('lives, game over and the survival mode', () => {
  const g = new FallingGame({ mode: 'falling', words: ['cat'], rng: mulberry32(1) });
  g.start();
  for (let i = 0; i < 400 && g.state.status === 'running'; i++) g.step(250);
  assert.equal(g.state.status, 'over'); assert.equal(g.state.lives, 0);
  g.step(1000); assert.equal(g.type('c'), 'none');
  const s = new FallingGame({ mode: 'survival', words: ['cat', 'dog', 'sun'], rng: mulberry32(1) });
  s.start();
  assert.equal(s.state.lives, 1);
  for (let i = 0; i < 100 && s.state.status === 'running'; i++) s.step(250);
  assert.equal(s.state.status, 'over');
  const t = new FallingGame({ mode: 'falling', words: ['cat', 'dog', 'sun'], rng: mulberry32(1) });
  t.start(); t.type('c'); t.step(20000);
  assert.equal(t.state.targetId, null, 'losing the target word releases the lock');
});
test('difficulty ramps: levels speed falling words up, survival speeds up with time', () => {
  const g = game(); g.start();
  const s0 = g.speed(), i0 = g.spawnInterval();
  g.state.wordsCleared = 24; g.state.level = 4;
  assert.ok(g.speed() > s0 && g.spawnInterval() < i0);
  const sv = game('survival'); sv.start();
  const v0 = sv.speed(); sv.state.elapsedMs = 120_000;
  assert.ok(sv.speed() > v0 * 1.5 && sv.spawnInterval() < 1000);
  const lvl = game(); lvl.start();
  for (let i = 0; i < 8; i++) { lvl.state.words = [{ id: 900 + i, text: 'ab', x: 0.1, y: 0.1 }]; lvl.type('a'); lvl.type('b'); }
  assert.equal(lvl.state.level, 2);
});
test('games work with other languages (Roman Urdu words)', () => {
  const g = new FallingGame({ mode: 'falling', words: languageById('rur').words, rng: mulberry32(5) });
  g.start();
  for (let i = 0; i < 60; i++) g.step(100);
  assert.ok(g.state.words.length >= 2 && g.state.words.every((w) => /^[a-z]+$/.test(w.text)));
});

/* ------------------------------ game results in the ranking ------------------------------ */
test('games earn XP and practice time, unlock badges, and never move the rating', () => {
  const base: RankingState = { ...newRankingState(), initialised: true, rating: 1500, rd: 80, level: 5, lastT: 1 };
  const t = new Date(2026, 10, 3, 12).getTime();
  let r = recordGame(base, { t, kind: 'falling', score: 360, seconds: 200, wordsCleared: 30, dailyGoalMinutes: 15 });
  assert.equal(r.state.rating, 1500); assert.equal(r.state.sessions, 0);
  assert.ok(r.xpGained >= 60 && r.state.games.played === 1 && r.state.games.falling === 360);
  assert.ok(r.state.achievements['high-scorer']);
  assert.ok(r.state.days['2026-11-03']!.minutes > 3, 'game time counts toward the streak');
  assert.equal(r.state.days['2026-11-03']!.sessions, 0);
  r = recordGame(r.state, { t, kind: 'survival', score: 100, seconds: 95, wordsCleared: 12, dailyGoalMinutes: 15 });
  assert.ok(r.state.achievements.survivor && r.state.games.survival === 95);
  for (let i = 0; i < 3; i++) r = recordGame(r.state, { t, kind: 'falling', score: 20, seconds: 20, wordsCleared: 2, dailyGoalMinutes: 15 });
  assert.ok(r.state.achievements.gamer);
  assert.equal(sanitizeRanking(JSON.parse(JSON.stringify(r.state))).games.played, 5);
});
