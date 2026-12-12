import type { Metrics } from '../core/types.ts';
import type { TypingSession } from '../input/session.ts';

export interface DifficultyOutcome { change: 'harder' | 'easier' | 'same'; level: number; advice: string }

/** Productive-struggle zone: raw accuracy between these keeps difficulty where it is. */
export const ZONE = { lo: 0.9, hi: 0.95 };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Keeps the user in the productive-struggle zone (about 90-95% accuracy): push harder when it is too easy,
 * ease off when errors pile up or frustration signs appear, and suggest a break when fatigue shows.
 */
export class DifficultyController {
  level: number;
  accEma: number | null = null;
  lowStreak = 0;
  history: { netWpm: number; acc: number }[] = [];

  constructor(initial = 0.4) { this.level = clamp(initial, 0.05, 0.95); }

  update(m: Metrics, opts: { frustrated?: boolean } = {}): DifficultyOutcome {
    const acc = m.rawAccuracy;
    this.accEma = this.accEma === null ? acc : 0.6 * this.accEma + 0.4 * acc;
    this.history.push({ netWpm: m.netWpm, acc });
    let delta = 0;
    let advice = 'You are in the productive zone. Keep going.';
    if (acc < 0.86 || opts.frustrated) {
      this.lowStreak++;
      delta = -0.12 - (this.lowStreak >= 2 ? 0.1 : 0);
      advice = this.lowStreak >= 2 ? 'Errors are piling up. Slow down and aim for clean keystrokes; the next text will be easier.' : 'That was tough. The next one will be a little easier.';
    } else if (acc < ZONE.lo) {
      this.lowStreak = 0; delta = -0.04; advice = 'Slightly too hard. Easing off a little.';
    } else if (acc <= ZONE.hi) {
      this.lowStreak = 0; delta = 0;
    } else if (acc < 0.97) {
      this.lowStreak = 0; delta = 0.02; advice = 'Accurate. Nudging the difficulty up.';
    } else {
      this.lowStreak = 0; delta = 0.05; advice = 'Very accurate. Raising the difficulty (longer words, more of your weak spots).';
    }
    const before = this.level;
    this.level = clamp(this.level + delta, 0.05, 0.95);
    return { change: this.level > before + 0.005 ? 'harder' : this.level < before - 0.005 ? 'easier' : 'same', level: this.level, advice };
  }

  /** Fatigue: speed and accuracy both sliding over the last three exercises, or a long session. */
  fatigueSuggested(minutesElapsed: number): boolean {
    if (minutesElapsed >= 25) return true;
    const h = this.history.slice(-3);
    if (h.length < 3) return false;
    const slowing = h[2]!.netWpm < h[0]!.netWpm * 0.9;
    const sloppier = h[2]!.acc < h[0]!.acc - 0.02;
    return slowing && sloppier;
  }

  /** Real-time hint from the keystrokes so far (used while a text is being typed). */
  static live(session: TypingSession, baselineMs: number): 'slow' | 'fast' | null {
    const chars = session.keystrokes.filter((k) => k.kind !== 'backspace').slice(-12);
    if (chars.length < 8) return null;
    const errs = chars.filter((k) => !k.correct).length;
    if (errs >= 4) return 'slow';
    const lat = chars.map((k) => k.latency).filter((v): v is number => v !== null && v < 2000).sort((a, b) => a - b);
    if (errs === 0 && lat.length >= 6 && lat[lat.length >> 1]! < baselineMs * 0.7) return 'fast';
    return null;
  }

  /** Backspace-heavy or error-dense runs count as frustration. */
  static frustrated(session: TypingSession): boolean {
    const total = session.keystrokes.length || 1;
    const back = session.keystrokes.filter((k) => k.kind === 'backspace').length;
    return back / total > 0.3 || session.metrics().errorsPer100 > 20;
  }
}
