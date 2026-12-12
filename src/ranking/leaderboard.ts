import { dayKey, streakCount, type RankingState } from './state.ts';
import { levelName } from './rating.ts';

export type BoardId = 'rating' | 'wpm' | 'streak' | 'xp';
export interface BoardRow { id: string; name: string; value: number; display: string; rank: number; you: boolean }
export const BOARD_LABEL: Record<BoardId, string> = { rating: 'Rating', wpm: 'Best WPM', streak: 'Streak', xp: 'XP' };

/** Local-only leaderboards across the profiles stored on this device. Nothing is sent anywhere. */
export function buildBoards(entries: { id: string; name: string; state: RankingState }[], currentId: string, now: number): Record<BoardId, BoardRow[]> {
  const today = dayKey(now);
  const make = (value: (s: RankingState) => number, display: (s: RankingState, v: number) => string): BoardRow[] =>
    entries.map((e) => { const v = value(e.state); return { id: e.id, name: e.name, value: v, display: v > 0 ? display(e.state, v) : '—', rank: 0, you: e.id === currentId }; })
      .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name))
      .map((r, i) => ({ ...r, rank: i + 1 }));
  return {
    rating: make((s) => (s.initialised ? s.rating : 0), (s, v) => `${Math.round(v)} · ${levelName(s.level)}`),
    wpm: make((s) => s.pbs.netWpm?.value ?? 0, (_s, v) => `${v.toFixed(1)} WPM`),
    streak: make((s) => streakCount(s.days, today), (_s, v) => `${v} day${v === 1 ? '' : 's'}`),
    xp: make((s) => s.xp, (_s, v) => `${Math.round(v)} XP`),
  };
}
