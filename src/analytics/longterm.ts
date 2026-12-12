import { addDays, dayKey, streakCount, weekStart, type DayStat, type RankingState } from '../ranking/state.ts';

export interface DayPoint { key: string; minutes: number; wpm: number | null; acc: number | null; xp: number }
/** One point per calendar day, oldest first. WPM and accuracy are averages of that day's rated exercises. */
export function dailySeries(state: RankingState, today: string, days = 30): DayPoint[] {
  const out: DayPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const key = addDays(today, -i), d = state.days[key];
    out.push({ key, minutes: d?.minutes ?? 0, wpm: d?.rated ? (d.wpmSum ?? 0) / d.rated : null, acc: d?.rated ? (d.accSum ?? 0) / d.rated : null, xp: d?.xp ?? 0 });
  }
  return out;
}

/** Minutes practised per week (Monday to Sunday), oldest first. */
export function weeklyMinutes(state: RankingState, today: string, weeks = 8): { label: string; minutes: number }[] {
  const out: { label: string; minutes: number }[] = [];
  const thisWeek = weekStart(today);
  for (let w = weeks - 1; w >= 0; w--) {
    const start = addDays(thisWeek, -7 * w);
    let minutes = 0;
    for (let i = 0; i < 7; i++) minutes += state.days[addDays(start, i)]?.minutes ?? 0;
    out.push({ label: start.slice(5), minutes });
  }
  return out;
}

export interface CalCell { key: string; minutes: number; level: 0 | 1 | 2 | 3 | 4; future: boolean }
/** GitHub-style grid: one column per week, seven rows (Monday first). Level is relative to the daily goal. */
export function calendarGrid(state: RankingState, today: string, weeks = 26, goal = 15): CalCell[][] {
  const start = addDays(weekStart(today), -7 * (weeks - 1));
  const cols: CalCell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: CalCell[] = [];
    for (let d = 0; d < 7; d++) {
      const key = addDays(start, w * 7 + d), minutes = state.days[key]?.minutes ?? 0;
      const f = minutes / Math.max(1, goal);
      col.push({ key, minutes, future: key > today, level: minutes <= 0 ? 0 : f < 0.25 ? 1 : f < 0.5 ? 2 : f < 1 ? 3 : 4 });
    }
    cols.push(col);
  }
  return cols;
}

export interface Forecast { status: 'insufficient' | 'top' | 'reached' | 'plateau' | 'ok'; sessions?: number; days?: number; perSession?: number }
/**
 * Improvement forecast: the recent trend of your rating (least-squares slope over the last 20 points) projected to
 * the next level. It assumes the recent pace continues, so it is an estimate, not a promise.
 */
export function forecast(history: { rating: number }[], nextFloor: number | null, sessionsPerDay: number): Forecast {
  if (nextFloor === null) return { status: 'top' };
  const pts = history.slice(-20);
  if (pts.length < 8) return { status: 'insufficient' };
  const n = pts.length, mx = (n - 1) / 2, my = pts.reduce((s, p) => s + p.rating, 0) / n;
  let num = 0, den = 0;
  pts.forEach((p, i) => { num += (i - mx) * (p.rating - my); den += (i - mx) ** 2; });
  const slope = num / den;
  const current = pts[n - 1]!.rating;
  if (current >= nextFloor) return { status: 'reached', perSession: slope };
  if (slope < 0.3) return { status: 'plateau', perSession: slope };
  const sessions = Math.ceil((nextFloor - current) / slope);
  if (sessions > 3000) return { status: 'plateau', perSession: slope };
  return { status: 'ok', sessions, days: Math.max(1, Math.ceil(sessions / Math.max(0.5, sessionsPerDay))), perSession: slope };
}

export interface WeekStats { minutes: number; sessions: number; activeDays: number; avgWpm: number | null; avgAcc: number | null; xp: number }
function weekStats(days: Record<string, DayStat>, start: string, end: string): WeekStats {
  let minutes = 0, sessions = 0, active = 0, xp = 0, wsum = 0, asum = 0, rated = 0;
  for (let i = 0; i < 7; i++) {
    const k = addDays(start, i);
    if (k > end) break;
    const d = days[k];
    if (!d) continue;
    minutes += d.minutes; sessions += d.sessions; xp += d.xp; if (d.minutes > 0) active++;
    wsum += d.wpmSum ?? 0; asum += d.accSum ?? 0; rated += d.rated ?? 0;
  }
  return { minutes, sessions, activeDays: active, avgWpm: rated ? wsum / rated : null, avgAcc: rated ? asum / rated : null, xp };
}
export function weeklySummary(state: RankingState, today: string): { thisWeek: WeekStats; lastWeek: WeekStats; streak: number } {
  const start = weekStart(today);
  return { thisWeek: weekStats(state.days, start, today), lastWeek: weekStats(state.days, addDays(start, -7), addDays(start, -1)), streak: streakCount(state.days, today) };
}
void dayKey;
