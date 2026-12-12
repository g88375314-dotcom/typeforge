import type { RankingState } from './state.ts';

export type SkillAxis = 'accuracy' | 'speed' | 'rhythm' | 'endurance' | 'symbols' | 'numbers' | 'code';
export interface AchCtx {
  state: RankingState;           // state AFTER this session was applied
  counted: boolean; rated: boolean;
  keys: number; netWpm: number; rawAccuracy: number; errors: number; rhythm: number; consistency: number;
  maxRun: number; streak: number;
  skills: Record<SkillAxis, number | null>;
  promoted: boolean; raceWon: boolean; dailyGoalHit: boolean; weeklyGoalHit: boolean;
}
export interface AchDef { id: string; name: string; blurb: string; xp: number; glyph: string; test: (c: AchCtx) => boolean }

const speed = (n: number) => (c: AchCtx) => c.counted && c.rated && c.keys >= 60 && c.rawAccuracy >= 0.92 && c.netWpm >= n;
const lvl = (n: number) => (c: AchCtx) => c.state.level >= n;
const skill = (a: SkillAxis, n: number) => (c: AchCtx) => (c.skills[a] ?? 0) >= n;

export const ACHIEVEMENTS: AchDef[] = [
  { id: 'placed', name: 'Know thyself', blurb: 'Finish the placement test.', xp: 100, glyph: '◎', test: () => false },
  { id: 'first-steps', name: 'First steps', blurb: 'Finish your first counted exercise.', xp: 20, glyph: '1', test: (c) => c.counted },
  { id: 'ten-down', name: 'Ten down', blurb: 'Complete 10 counted exercises.', xp: 40, glyph: '10', test: (c) => c.state.sessions >= 10 },
  { id: 'century', name: 'Century', blurb: 'Complete 100 counted exercises.', xp: 150, glyph: '100', test: (c) => c.state.sessions >= 100 },
  { id: 'key-thousand', name: 'A thousand keys', blurb: 'Type 1,000 counted keystrokes.', xp: 40, glyph: '1k', test: (c) => c.state.keystrokes >= 1000 },
  { id: 'key-ten-thousand', name: 'Ten thousand keys', blurb: 'Type 10,000 counted keystrokes.', xp: 150, glyph: '10k', test: (c) => c.state.keystrokes >= 10000 },
  { id: 'sharpshooter', name: 'Sharpshooter', blurb: '98% accuracy or better over 100+ keystrokes.', xp: 60, glyph: '◉', test: (c) => c.counted && c.keys >= 100 && c.rawAccuracy >= 0.98 },
  { id: 'flawless', name: 'Flawless', blurb: 'A text of 40+ keystrokes with zero mistakes.', xp: 40, glyph: '✓', test: (c) => c.counted && c.keys >= 40 && c.errors === 0 },
  { id: 'run-100', name: 'In the zone', blurb: '100 correct keystrokes in a row.', xp: 60, glyph: '≫', test: (c) => c.counted && c.maxRun >= 100 },
  { id: 'speed-40', name: 'Warming up', blurb: '40 WPM at 92%+ accuracy.', xp: 40, glyph: '40', test: speed(40) },
  { id: 'speed-60', name: 'Quick fingers', blurb: '60 WPM at 92%+ accuracy.', xp: 80, glyph: '60', test: speed(60) },
  { id: 'speed-80', name: 'Lightning', blurb: '80 WPM at 92%+ accuracy.', xp: 150, glyph: '80', test: speed(80) },
  { id: 'speed-100', name: 'Century club', blurb: '100 WPM at 92%+ accuracy.', xp: 300, glyph: '100', test: speed(100) },
  { id: 'steady', name: 'Steady hands', blurb: 'Consistency of 80+ over 60+ keystrokes.', xp: 50, glyph: '≈', test: (c) => c.counted && c.keys >= 60 && c.consistency >= 80 },
  { id: 'metronome', name: 'Human metronome', blurb: 'Rhythm score of 85+ over 60+ keystrokes.', xp: 60, glyph: '♪', test: (c) => c.counted && c.keys >= 60 && c.rhythm >= 85 },
  { id: 'marathon', name: 'Marathon', blurb: '400+ keystrokes in one text at 92%+ accuracy.', xp: 80, glyph: '⌁', test: (c) => c.counted && c.keys >= 400 && c.rawAccuracy >= 0.92 },
  { id: 'streak-3', name: 'Three in a row', blurb: 'Practise 3 days in a row.', xp: 30, glyph: '3d', test: (c) => c.streak >= 3 },
  { id: 'streak-7', name: 'A full week', blurb: 'Practise 7 days in a row.', xp: 80, glyph: '7d', test: (c) => c.streak >= 7 },
  { id: 'streak-30', name: 'A full month', blurb: 'Practise 30 days in a row.', xp: 300, glyph: '30d', test: (c) => c.streak >= 30 },
  { id: 'goal-getter', name: 'Goal getter', blurb: 'Reach your daily practice goal.', xp: 30, glyph: '☑', test: (c) => c.dailyGoalHit },
  { id: 'week-warrior', name: 'Week warrior', blurb: 'Reach your daily goal on 5 days in one week.', xp: 120, glyph: '5/7', test: (c) => c.weeklyGoalHit },
  { id: 'rank-up', name: 'Moving up', blurb: 'Earn your first rank promotion.', xp: 60, glyph: '▲', test: (c) => c.promoted },
  { id: 'rank-apprentice', name: 'Apprentice', blurb: 'Reach the Apprentice tier.', xp: 60, glyph: 'A', test: lvl(3) },
  { id: 'rank-skilled', name: 'Skilled', blurb: 'Reach the Skilled tier.', xp: 100, glyph: 'S', test: lvl(6) },
  { id: 'rank-expert', name: 'Expert', blurb: 'Reach the Expert tier.', xp: 200, glyph: 'E', test: lvl(9) },
  { id: 'rank-master', name: 'Master', blurb: 'Reach the Master tier.', xp: 400, glyph: 'M', test: lvl(12) },
  { id: 'rank-grandmaster', name: 'Grandmaster', blurb: 'Reach Grandmaster.', xp: 800, glyph: 'G', test: lvl(15) },
  { id: 'symbol-smith', name: 'Symbol smith', blurb: 'Symbols skill of 70+.', xp: 80, glyph: '#', test: skill('symbols', 70) },
  { id: 'number-cruncher', name: 'Number cruncher', blurb: 'Numbers skill of 70+.', xp: 80, glyph: '7', test: skill('numbers', 70) },
  { id: 'coder', name: 'Coder', blurb: 'Code skill of 60+.', xp: 80, glyph: '{}', test: skill('code', 60) },
  { id: 'gamer', name: 'Game on', blurb: 'Play 5 typing games.', xp: 40, glyph: '▶', test: () => false },
  { id: 'high-scorer', name: 'High scorer', blurb: 'Score 300 in Falling Words.', xp: 80, glyph: '★', test: () => false },
  { id: 'survivor', name: 'Survivor', blurb: 'Last 90 seconds in Survival.', xp: 100, glyph: '♥', test: () => false },
  { id: 'ghost-buster', name: 'Ghost buster', blurb: 'Win a ghost race.', xp: 60, glyph: '◐', test: (c) => c.raceWon },
];
export const achievementById = (id: string) => ACHIEVEMENTS.find((a) => a.id === id);
