import type { Keystroke, Metrics } from '../core/types.ts';
import { median } from '../model/stats.ts';

export type CheatCode = 'synthetic' | 'impossible-speed' | 'uniform-timing' | 'paste-like' | 'no-keyup';
export interface CheatFlag { code: CheatCode; detail: string }

/** Documented thresholds (humans: net WPM < 250, median key gap > ~50 ms, timing CV about 0.3-0.7). */
export const LIMITS = { maxNetWpm: 260, maxBurstWpm: 320, minMedianGapMs: 28, minCv: 0.05, pasteGapMs: 3, pasteShare: 0.3 };

/**
 * Sanity checks run on every finished text. Any flag excludes the session from rating, XP, personal bests and
 * achievements (it is still shown to the user, with the reason). Pasted text and drag-drop never reach here
 * because the typing surface blocks them; these checks catch automation that slips through.
 */
export function checkSession(i: { keystrokes: Keystroke[]; metrics: Metrics; blockedSynthetic: number }): CheatFlag[] {
  const flags: CheatFlag[] = [];
  const m = i.metrics;
  const chars = i.keystrokes.filter((k) => k.kind !== 'backspace');
  if (i.blockedSynthetic > 0) flags.push({ code: 'synthetic', detail: `${i.blockedSynthetic} automated key event(s) were blocked` });
  if (chars.length >= 20) {
    if (m.netWpm > LIMITS.maxNetWpm || m.burstWpm > LIMITS.maxBurstWpm) flags.push({ code: 'impossible-speed', detail: `${Math.round(Math.max(m.netWpm, m.burstWpm))} WPM is beyond human typing` });
    else if (m.medianLatencyMs !== null && m.medianLatencyMs < LIMITS.minMedianGapMs) flags.push({ code: 'impossible-speed', detail: `median key gap of ${Math.round(m.medianLatencyMs)} ms is too fast for a human` });
  }
  if (chars.length >= 25 && m.consistencyCv > 0 && m.consistencyCv < LIMITS.minCv) flags.push({ code: 'uniform-timing', detail: 'key timing is machine-regular' });
  if (chars.length >= 25 && m.consistencyCv === 0 && m.medianLatencyMs !== null) flags.push({ code: 'uniform-timing', detail: 'every key gap was identical' });
  if (chars.length >= 20) {
    const fast = chars.filter((k) => k.latency !== null && k.latency <= LIMITS.pasteGapMs).length;
    if (fast / chars.length >= LIMITS.pasteShare) flags.push({ code: 'paste-like', detail: 'many characters arrived within a few milliseconds' });
  }
  if (chars.length >= 30 && chars.every((k) => k.dwell === null)) flags.push({ code: 'no-keyup', detail: 'no key releases were recorded' });
  void median;
  return flags;
}
