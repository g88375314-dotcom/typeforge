import type { Keystroke, Metrics } from '../core/types.ts';
import { difficultyOf } from '../generator/score.ts';
import { isMastered } from '../model/bkt.ts';
import type { LearnerModel } from '../model/learner.ts';
import { ACHIEVEMENTS, type AchCtx, type SkillAxis } from './achievements.ts';
import { checkSession, type CheatFlag } from './anticheat.ts';
import { difficultyFactor, levelForRating, levelName, performance, sessionXp, stepLevel, updateRating, xpLevel } from './rating.ts';
import { addDays, dayKey, longestStreak, streakCount, weekStart, type DayStat, type PB, type RankingState } from './state.ts';

export interface SessionInput {
  t: number; kind: 'practice' | 'exercise' | 'race'; scenario: string;
  /** false for speed-locked / zen lessons: they earn XP and accuracy skill but do not move the speed rating or personal bests. */
  rated: boolean;
  metrics: Metrics; keystrokes: Keystroke[]; expected: string; typed: string; blockedSynthetic: number;
  dailyGoalMinutes: number;
  race?: { won: boolean };
}
export interface RankEvent { type: 'xp' | 'level-up' | 'level-down' | 'pb' | 'achievement' | 'flagged' | 'daily-goal' | 'weekly-goal' | 'xp-level'; message: string }
export interface RecordResult { state: RankingState; events: RankEvent[]; counted: boolean; flags: CheatFlag[]; ratingDelta: number; xpGained: number }

/** Adds practice time to today, checks the daily/weekly goals and returns the streak. Shared by exercises and games. */
function touchDay(state: RankingState, t: number, minutes: number, keystrokes: number, goalMinutes: number, events: RankEvent[]) {
  const today = dayKey(t);
  const day: DayStat = state.days[today] ?? { minutes: 0, keystrokes: 0, sessions: 0, xp: 0, goalHit: false };
  const firstToday = day.sessions === 0;
  day.minutes += minutes; day.keystrokes += keystrokes; day.sessions++;
  state.days[today] = day;
  let xpBonus = 0, dailyGoalHit = false, weeklyGoalHit = false;
  if (!day.goalHit && day.minutes >= goalMinutes) {
    day.goalHit = true; dailyGoalHit = true; xpBonus += 30;
    events.push({ type: 'daily-goal', message: `Daily goal reached (${Math.round(goalMinutes)} min). +30 XP` });
    const wk = weekStart(today);
    let hits = 0;
    for (let i = 0; i < 7; i++) if (state.days[addDays(wk, i)]?.goalHit) hits++;
    if (hits >= WEEKLY_DAYS && state.weekAwarded !== wk) { state.weekAwarded = wk; weeklyGoalHit = true; xpBonus += 100; events.push({ type: 'weekly-goal', message: 'Weekly goal reached: 5 days on target! +100 XP' }); }
  }
  return { day, firstToday, streak: streakCount(state.days, today), xpBonus, dailyGoalHit, weeklyGoalHit };
}

export const MIN_KEYS = 10, MIN_RATED_KEYS = 15, WEEKLY_DAYS = 5;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const ewma = (prev: number | null, x: number, a = 0.25) => (prev === null ? x : prev + a * (x - prev));
const PB_LABEL: Record<string, string> = { netWpm: 'speed', effectiveWpm: 'effective speed', accuracy: 'accuracy', burstWpm: 'burst speed', longestRun: 'clean run' };

export function longestCleanRun(keystrokes: Keystroke[]): number {
  let best = 0, cur = 0;
  for (const k of keystrokes) { if (k.kind === 'backspace') continue; cur = k.correct ? cur + 1 : 0; best = Math.max(best, cur); }
  return best;
}

/** The seven radar axes. Accuracy/speed/rhythm/endurance are running averages from sessions; symbols/numbers/code come from the learner model. */
export function skillView(state: RankingState, model?: LearnerModel): Record<SkillAxis, number | null> {
  const avgPl = (pred: (id: string) => boolean): number | null => {
    if (!model) return null;
    const v = [...model.items.values()].filter((i) => i.n >= 3 && pred(i.id)).map((i) => i.pL);
    return v.length >= 2 ? (100 * v.reduce((s, x) => s + x, 0)) / v.length : null;
  };
  return {
    ...state.skills,
    symbols: avgPl((id) => id.startsWith('shift:') || id.startsWith('punct:')),
    numbers: avgPl((id) => id.startsWith('number:')),
    code: avgPl((id) => id === 'scenario:code' || /^punct:[(){}\[\]=;]$/.test(id)) ,
  };
}

/** Apply one finished text to the ranking state. Pure: returns a new state and the events to show. */
export function recordSession(state0: RankingState, input: SessionInput, ctx: { model?: LearnerModel } = {}): RecordResult {
  const state: RankingState = structuredClone(state0);
  const events: RankEvent[] = [];
  const m = input.metrics;
  const flags = checkSession({ keystrokes: input.keystrokes, metrics: m, blockedSynthetic: input.blockedSynthetic });
  if (flags.length) {
    state.flagged++;
    state.flaggedLog = [...state.flaggedLog.slice(-19), { t: input.t, codes: flags.map((f) => f.code) }];
    events.push({ type: 'flagged', message: `Not counted: ${flags.map((f) => f.detail).join('; ')}.` });
    return { state, events, counted: false, flags, ratingDelta: 0, xpGained: 0 };
  }
  if (m.keystrokes < MIN_KEYS) return { state, events, counted: false, flags, ratingDelta: 0, xpGained: 0 };

  const diff = difficultyOf(input.expected);
  const ratingBefore = state.rating;
  let promoted = false;

  /* ---- rating and level (rated texts only) ---- */
  if (input.rated && m.keystrokes >= MIN_RATED_KEYS) {
    const perf = performance(m, diff);
    if (!state.initialised) {
      state.rating = perf.rating; state.rd = 250; state.initialised = true; state.level = levelForRating(state.rating);
    } else {
      const idle = state.lastT ? Math.max(0, (input.t - state.lastT) / 86_400_000) : 0;
      const u = updateRating(state.rating, state.rd, perf, idle);
      state.rating = u.rating; state.rd = u.rd;
      const st = stepLevel(state, state.rating, state.rd);
      state.level = st.level; state.promo = st.promo; state.demo = st.demo;
      if (st.moved === 'up') { promoted = true; events.push({ type: 'level-up', message: `Promoted to ${levelName(state.level)}!` }); }
      if (st.moved === 'down') events.push({ type: 'level-down', message: `Your rating has settled lower: now ${levelName(state.level)}. Keep practising to climb back.` });
    }
    state.lastT = input.t;
    state.history = [...state.history.slice(-199), { t: input.t, rating: Math.round(state.rating), rd: Math.round(state.rd) }];
  }

  /* ---- days, streak, goals ---- */
  const d = touchDay(state, input.t, m.durationMs / 60000, m.keystrokes, input.dailyGoalMinutes, events);
  if (input.rated) { d.day.wpmSum = (d.day.wpmSum ?? 0) + m.netWpm; d.day.accSum = (d.day.accSum ?? 0) + m.rawAccuracy; d.day.rated = (d.day.rated ?? 0) + 1; }
  const streak = d.streak;
  state.sessions++; state.keystrokes += m.keystrokes;
  let xp = sessionXp(m, diff, streak) + d.xpBonus + (d.firstToday ? 10 : 0);
  const dailyGoalHit = d.dailyGoalHit, weeklyGoalHit = d.weeklyGoalHit;
  const day = d.day;

  /* ---- skills ---- */
  const norm = m.effectiveWpm / difficultyFactor(diff);
  state.skills.accuracy = ewma(state.skills.accuracy, clamp((m.rawAccuracy - 0.85) / 0.145, 0, 1) * 100);
  if (input.rated) {
    state.skills.speed = ewma(state.skills.speed, clamp((norm - 10) / 90, 0, 1) * 100);
    if (m.rhythm > 0) state.skills.rhythm = ewma(state.skills.rhythm, m.rhythm);
  }
  if (m.keystrokes >= 120) {
    const drift = m.fatigueDriftPct === null ? 0 : Math.min(0, m.fatigueDriftPct) / 100;
    state.skills.endurance = ewma(state.skills.endurance, 100 * clamp(0.5 * clamp(m.keystrokes / 400, 0, 1) + 0.5 * (1 + drift), 0, 1) * m.rawAccuracy ** 2);
  }

  /* ---- personal bests ---- */
  const maxRun = longestCleanRun(input.keystrokes);
  const bump = (key: keyof RankingState['pbs'], value: number, ok: boolean) => {
    const cur = state.pbs[key];
    if (ok && value > 0 && (!cur || value > cur.value + 1e-9)) { const hadOne = !!cur; state.pbs[key] = { value, t: input.t } as PB; if (hadOne) events.push({ type: 'pb', message: `New personal best: ${PB_LABEL[key]} ${key === 'accuracy' ? (value * 100).toFixed(1) + '%' : Math.round(value) + (key === 'longestRun' ? '' : ' WPM')}` }); }
  };
  if (input.rated) {
    bump('netWpm', m.netWpm, m.keystrokes >= 40 && m.rawAccuracy >= 0.9);
    bump('effectiveWpm', m.effectiveWpm, m.keystrokes >= 40);
    bump('burstWpm', m.burstWpm, m.burstWpm > 0 && m.rawAccuracy >= 0.9);
  }
  bump('accuracy', m.rawAccuracy, m.keystrokes >= 80);
  bump('longestRun', maxRun, maxRun >= 20);

  /* ---- races ---- */
  if (input.race) { if (input.race.won) state.races.won++; else state.races.lost++; }

  /* ---- achievements ---- */
  const skills = skillView(state, ctx.model);
  const ac: AchCtx = {
    state, counted: true, rated: input.rated, keys: m.keystrokes, netWpm: m.netWpm, rawAccuracy: m.rawAccuracy, errors: m.errors,
    rhythm: m.rhythm, consistency: m.consistency, maxRun, streak, skills, promoted, raceWon: !!input.race?.won, dailyGoalHit, weeklyGoalHit,
  };
  for (const a of ACHIEVEMENTS) {
    if (state.achievements[a.id] || !a.test(ac)) continue;
    state.achievements[a.id] = input.t; xp += a.xp;
    events.push({ type: 'achievement', message: `Achievement unlocked: ${a.name} (+${a.xp} XP)` });
  }

  /* ---- XP and XP level ---- */
  const lvBefore = xpLevel(state.xp);
  state.xp += xp; day.xp += xp;
  if (xpLevel(state.xp) > lvBefore) events.push({ type: 'xp-level', message: `Level ${xpLevel(state.xp)} reached!` });
  events.unshift({ type: 'xp', message: `+${xp} XP` });
  return { state, events, counted: true, flags, ratingDelta: input.rated ? state.rating - ratingBefore : 0, xpGained: xp };
}

/** The placement test sets the starting rating directly (it was measured over many short, varied lines). */
export function initFromPlacement(state0: RankingState, rating: number, t: number): RecordResult {
  const state: RankingState = structuredClone(state0);
  const events: RankEvent[] = [];
  state.rating = rating; state.rd = 140; state.initialised = true; state.level = levelForRating(rating); state.promo = 0; state.demo = 0; state.lastT = t;
  state.history = [...state.history.slice(-199), { t, rating: Math.round(rating), rd: 140 }];
  let xp = 0;
  if (!state.achievements.placed) { state.achievements.placed = t; xp = 100; events.push({ type: 'achievement', message: 'Achievement unlocked: Know thyself (+100 XP)' }); }
  state.xp += xp;
  events.push({ type: 'level-up', message: `Starting rank: ${levelName(state.level)} (rating ${Math.round(rating)})` });
  return { state, events, counted: true, flags: [], ratingDelta: 0, xpGained: xp };
}

export interface RankSummary {
  levelName: string; tier: string; rating: number; rd: number; initialised: boolean;
  promo: number; demo: number; xp: number; xpLevel: number; streak: number; best: number;
  todayMinutes: number; weekDays: number;
}
export function summarize(state: RankingState, now: number, dailyGoal: number): RankSummary {
  const today = dayKey(now), wk = weekStart(today);
  let weekDays = 0;
  for (let i = 0; i < 7; i++) if ((state.days[addDays(wk, i)]?.minutes ?? 0) >= dailyGoal) weekDays++;
  return {
    levelName: levelName(state.level), tier: levelName(state.level).split(' ')[0]!, rating: Math.round(state.rating), rd: Math.round(state.rd), initialised: state.initialised,
    promo: state.promo, demo: state.demo, xp: Math.round(state.xp), xpLevel: xpLevel(state.xp), streak: streakCount(state.days, today), best: longestStreak(state.days),
    todayMinutes: state.days[today]?.minutes ?? 0, weekDays,
  };
}
void isMastered;


export interface GameInput { t: number; kind: 'falling' | 'survival' | 'pack'; score: number; seconds: number; wordsCleared: number; dailyGoalMinutes: number }
/** Games earn XP, count as practice time for the streak and goals, and unlock badges. They never move the rating. */
export function recordGame(state0: RankingState, g: GameInput): RecordResult {
  const state: RankingState = structuredClone(state0);
  const events: RankEvent[] = [];
  const d = touchDay(state, g.t, g.seconds / 60, 0, g.dailyGoalMinutes, events);
  d.day.sessions--;                                   // a game is practice time, not an exercise
  state.games.played++;
  if (g.kind === 'falling') state.games.falling = Math.max(state.games.falling, Math.round(g.score));
  if (g.kind === 'survival') state.games.survival = Math.max(state.games.survival, Math.round(g.seconds));
  let xp = Math.min(150, Math.round(g.score / 12 + g.wordsCleared)) + d.xpBonus;
  const unlock = (id: string, ok: boolean) => { const a = ACHIEVEMENTS.find((x) => x.id === id); if (a && ok && !state.achievements[id]) { state.achievements[id] = g.t; xp += a.xp; events.push({ type: 'achievement', message: `Achievement unlocked: ${a.name} (+${a.xp} XP)` }); } };
  unlock('gamer', state.games.played >= 5); unlock('high-scorer', state.games.falling >= 300); unlock('survivor', state.games.survival >= 90);
  const before = xpLevel(state.xp);
  state.xp += xp; d.day.xp += xp;
  if (xpLevel(state.xp) > before) events.push({ type: 'xp-level', message: `Level ${xpLevel(state.xp)} reached!` });
  events.unshift({ type: 'xp', message: `+${xp} XP` });
  return { state, events, counted: true, flags: [], ratingDelta: 0, xpGained: xp };
}
