import type { CheatCode } from './anticheat.ts';

export const STREAK_MIN_MINUTES = 3;
export const MAX_LEVEL = 15;
export interface PB { value: number; t: number }
export interface Pbs { netWpm?: PB; effectiveWpm?: PB; accuracy?: PB; burstWpm?: PB; longestRun?: PB }
export interface DayStat { minutes: number; keystrokes: number; sessions: number; xp: number; goalHit?: boolean; wpmSum?: number; accSum?: number; rated?: number }
export interface GameStats { played: number; falling: number; survival: number }
export interface SkillScores { accuracy: number | null; speed: number | null; rhythm: number | null; endurance: number | null }

export interface RankingState {
  version: 1;
  initialised: boolean;
  rating: number; rd: number; lastT: number;
  level: number; promo: number; demo: number;
  xp: number; sessions: number; keystrokes: number; flagged: number;
  skills: SkillScores; pbs: Pbs; days: Record<string, DayStat>;
  achievements: Record<string, number>;
  races: { won: number; lost: number };
  games: GameStats;
  weekAwarded: string | null;
  history: { t: number; rating: number; rd: number }[];
  flaggedLog: { t: number; codes: CheatCode[] }[];
}

export const newRankingState = (): RankingState => ({
  version: 1, initialised: false, rating: 1000, rd: 350, lastT: 0, level: 0, promo: 0, demo: 0,
  xp: 0, sessions: 0, keystrokes: 0, flagged: 0,
  skills: { accuracy: null, speed: null, rhythm: null, endurance: null }, pbs: {}, days: {}, achievements: {},
  races: { won: 0, lost: 0 }, games: { played: 0, falling: 0, survival: 0 }, weekAwarded: null, history: [], flaggedLog: [],
});

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const sk = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : null);
const pb = (v: unknown): PB | undefined => { const o = v as Record<string, unknown> | null; return o && typeof o.value === 'number' && Number.isFinite(o.value) && typeof o.t === 'number' ? { value: o.value, t: o.t } : undefined; };

/** Storage and import files are untrusted: rebuild the state field by field with clamped numbers. */
export function sanitizeRanking(raw: unknown): RankingState {
  const d = newRankingState();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  const s = (r.skills && typeof r.skills === 'object' ? r.skills : {}) as Record<string, unknown>;
  const p = (r.pbs && typeof r.pbs === 'object' ? r.pbs : {}) as Record<string, unknown>;
  const days: Record<string, DayStat> = {};
  if (r.days && typeof r.days === 'object') {
    const keys = Object.keys(r.days).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort().slice(-400);
    for (const k of keys) { const v = (r.days as Record<string, Record<string, unknown>>)[k]!; days[k] = { minutes: num(v.minutes, 0, 1440, 0), keystrokes: num(v.keystrokes, 0, 1e6, 0), sessions: num(v.sessions, 0, 1e5, 0), xp: num(v.xp, 0, 1e6, 0), goalHit: v.goalHit === true, wpmSum: num(v.wpmSum, 0, 1e9, 0), accSum: num(v.accSum, 0, 1e7, 0), rated: Math.round(num(v.rated, 0, 1e5, 0)) }; }
  }
  const ach: Record<string, number> = {};
  if (r.achievements && typeof r.achievements === 'object') for (const [k, v] of Object.entries(r.achievements)) if (typeof v === 'number' && Number.isFinite(v) && k.length < 40) ach[k] = v;
  const races = (r.races && typeof r.races === 'object' ? r.races : {}) as Record<string, unknown>;
  const g = (r.games && typeof r.games === 'object' ? r.games : {}) as Record<string, unknown>;
  return {
    version: 1, initialised: r.initialised === true,
    rating: num(r.rating, 0, 4000, d.rating), rd: num(r.rd, 30, 350, d.rd), lastT: num(r.lastT, 0, 1e15, 0),
    level: Math.round(num(r.level, 0, MAX_LEVEL, 0)), promo: Math.round(num(r.promo, 0, 50, 0)), demo: Math.round(num(r.demo, 0, 50, 0)),
    xp: num(r.xp, 0, 1e9, 0), sessions: Math.round(num(r.sessions, 0, 1e7, 0)), keystrokes: Math.round(num(r.keystrokes, 0, 1e10, 0)), flagged: Math.round(num(r.flagged, 0, 1e6, 0)),
    skills: { accuracy: sk(s.accuracy), speed: sk(s.speed), rhythm: sk(s.rhythm), endurance: sk(s.endurance) },
    pbs: { netWpm: pb(p.netWpm), effectiveWpm: pb(p.effectiveWpm), accuracy: pb(p.accuracy), burstWpm: pb(p.burstWpm), longestRun: pb(p.longestRun) },
    days, achievements: ach,
    races: { won: Math.round(num(races.won, 0, 1e6, 0)), lost: Math.round(num(races.lost, 0, 1e6, 0)) },
    games: { played: Math.round(num(g.played, 0, 1e6, 0)), falling: Math.round(num(g.falling, 0, 1e7, 0)), survival: Math.round(num(g.survival, 0, 1e5, 0)) },
    weekAwarded: typeof r.weekAwarded === 'string' ? r.weekAwarded.slice(0, 10) : null,
    history: Array.isArray(r.history) ? r.history.slice(-200).flatMap((h: unknown) => { const o = h as Record<string, unknown>; return o && typeof o.t === 'number' && typeof o.rating === 'number' && typeof o.rd === 'number' ? [{ t: o.t, rating: o.rating, rd: o.rd }] : []; }) : [],
    flaggedLog: [],
  };
}

/* ---------------- calendar helpers (local time) ---------------- */
export const dayKey = (t: number): string => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function addDays(key: string, n: number): string { const [y, m, d] = key.split('-').map(Number) as [number, number, number]; return dayKey(new Date(y, m - 1, d + n).getTime()); }
/** Monday of the week containing `key`. */
export function weekStart(key: string): string { const [y, m, d] = key.split('-').map(Number) as [number, number, number]; const dow = (new Date(y, m - 1, d).getDay() + 6) % 7; return addDays(key, -dow); }

/** Consecutive days with enough practice, ending today (or yesterday if today has no practice yet). */
export function streakCount(days: Record<string, DayStat>, today: string): number {
  const ok = (k: string) => (days[k]?.minutes ?? 0) >= STREAK_MIN_MINUTES;
  let k = ok(today) ? today : addDays(today, -1);
  let n = 0;
  while (ok(k)) { n++; k = addDays(k, -1); }
  return n;
}
export function longestStreak(days: Record<string, DayStat>): number {
  const keys = Object.keys(days).filter((k) => days[k]!.minutes >= STREAK_MIN_MINUTES).sort();
  let best = 0, cur = 0, prev = '';
  for (const k of keys) { cur = prev && addDays(prev, 1) === k ? cur + 1 : 1; best = Math.max(best, cur); prev = k; }
  return best;
}
