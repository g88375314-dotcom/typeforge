import type { Metrics } from '../core/types.ts';
import { MAX_LEVEL } from './state.ts';

/* ---------------- rating scale ---------------- */
export const RD_MAX = 350, RD_MIN = 45;
const INACTIVITY_C = 12;                          // rating deviation grows by this * sqrt(days idle)
export const toRating = (wpm: number) => 400 + 22 * wpm;
export const fromRating = (r: number) => (r - 400) / 22;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Difficulty-scaled benchmark: the same speed on easy text is worth less than on hard text, so easy text cannot inflate rating. */
export const difficultyFactor = (d: number) => 1.15 - 0.3 * clamp(d, 0, 1);

export interface Perf { rating: number; sigma: number }
/**
 * Performance rating of one session: effective WPM (already penalised by errors) normalised for text difficulty,
 * nudged by consistency (+-6%) and by sloppiness (many errors per 100 keys). Longer sessions are less noisy,
 * so they carry a smaller sigma and move the rating more.
 */
export function performance(m: Pick<Metrics, 'effectiveWpm' | 'consistency' | 'errorsPer100' | 'keystrokes'>, difficulty: number): Perf {
  const norm = m.effectiveWpm / difficultyFactor(difficulty);
  const cons = 0.94 + 0.12 * ((m.consistency || 50) / 100);
  const sloppy = 1 - Math.min(0.2, Math.max(0, m.errorsPer100 - 8) / 100);
  return { rating: toRating(norm * cons * sloppy), sigma: clamp(260 * Math.sqrt(60 / Math.max(20, m.keystrokes)), 90, 380) };
}

/**
 * Glicko-style update as a Bayesian combination of the current belief (rating, deviation) and the new
 * measurement. Deviation grows while idle and shrinks with every session; a single outlier session is winsorised.
 */
export function updateRating(r: number, rd: number, perf: Perf, daysIdle: number): { rating: number; rd: number } {
  const rdi = Math.min(RD_MAX, Math.sqrt(rd * rd + INACTIVITY_C * INACTIVITY_C * Math.max(0, daysIdle)));
  const span = 2.5 * Math.sqrt(rdi * rdi + perf.sigma * perf.sigma);
  const measured = clamp(perf.rating, r - span, r + span);
  const w1 = 1 / (rdi * rdi), w2 = 1 / (perf.sigma * perf.sigma);
  return { rating: (r * w1 + measured * w2) / (w1 + w2), rd: Math.max(RD_MIN, Math.sqrt(1 / (w1 + w2))) };
}

/* ---------------- tiers, divisions, levels ---------------- */
export const TIER_NAMES = ['Novice', 'Apprentice', 'Skilled', 'Expert', 'Master', 'Grandmaster'];
export const TIER_FLOORS = [0, 900, 1300, 1700, 2100, 2500];
const DIVS = ['III', 'II', 'I'];

/** Ordinal ladder: Novice III .. Master I (15 steps) then Grandmaster (level 15). */
export function levelFloor(level: number): number {
  const L = clamp(Math.round(level), 0, MAX_LEVEL);
  if (L === MAX_LEVEL) return TIER_FLOORS[5]!;
  const tier = Math.floor(L / 3), div = L % 3;
  const lo = TIER_FLOORS[tier]!, hi = TIER_FLOORS[tier + 1]!;
  return lo + (div * (hi - lo)) / 3;
}
export const levelName = (level: number): string => { const L = clamp(Math.round(level), 0, MAX_LEVEL); return L === MAX_LEVEL ? 'Grandmaster' : `${TIER_NAMES[Math.floor(L / 3)]} ${DIVS[L % 3]}`; };
export const tierOf = (level: number): string => TIER_NAMES[Math.min(5, Math.floor(clamp(level, 0, MAX_LEVEL) / 3))]!;
export function levelForRating(r: number): number { let L = 0; while (L < MAX_LEVEL && r >= levelFloor(L + 1)) L++; return L; }

/** Sessions in a row that must qualify before the level changes (a lucky run is never enough). */
export const SUSTAIN = 5;
export function stepLevel(s: { level: number; promo: number; demo: number }, rating: number, rd: number): { level: number; promo: number; demo: number; moved: 'up' | 'down' | null } {
  let { level, promo, demo } = s;
  let moved: 'up' | 'down' | null = null;
  if (level < MAX_LEVEL && rating - 0.5 * rd >= levelFloor(level + 1)) { promo++; demo = 0; }
  else if (level > 0 && rating + 0.5 * rd < levelFloor(level) - 25) { demo++; promo = 0; }
  else { promo = 0; demo = 0; }
  if (promo >= SUSTAIN) { level++; promo = 0; moved = 'up'; }
  if (demo >= SUSTAIN) { level--; demo = 0; moved = 'down'; }
  return { level, promo, demo, moved };
}

/* ---------------- XP ---------------- */
export function sessionXp(m: { keystrokes: number; rawAccuracy: number }, difficulty: number, streakDays: number): number {
  const acc = clamp((m.rawAccuracy - 0.8) / 0.2, 0, 1);
  return Math.round((m.keystrokes / 8) * (0.3 + 0.7 * acc) * (0.8 + 0.6 * clamp(difficulty, 0, 1)) * (1 + Math.min(0.5, streakDays * 0.05)));
}
export const xpForLevel = (n: number) => 60 * (n - 1) ** 2;
export const xpLevel = (xp: number) => Math.floor(Math.sqrt(Math.max(0, xp) / 60)) + 1;
