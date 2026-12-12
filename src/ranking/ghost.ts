import type { Keystroke } from '../core/types.ts';
import { gauss, type Rng } from '../util/rand.ts';
import { checkSession } from './anticheat.ts';
import type { SessionRecordLike } from './types.ts';

/** An opponent that "types" the same text on a fixed timeline. Position = how many characters are in place at time t. */
export interface GhostRun { label: string; kind: 'self' | 'bot'; text: string; wpm: number; finishMs: number; positionAt: (ms: number) => number }

function positionFromPoints(times: number[], lens: number[]): (ms: number) => number {
  return (ms) => {
    if (ms < times[0]!) return 0;
    let lo = 0, hi = times.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (times[mid]! <= ms) lo = mid; else hi = mid - 1; }
    return lens[lo]!;
  };
}

/** Replay a stored run. The length after a keystroke is the cursor position of the next one, so backspaces are honoured. */
export function ghostFromKeystrokes(label: string, expected: string, keystrokes: Keystroke[], finalLen = expected.length): GhostRun | null {
  if (keystrokes.length < 5) return null;
  const t0 = keystrokes[0]!.t;
  const times = keystrokes.map((k) => k.t - t0);
  const lens = keystrokes.map((_, i) => (i + 1 < keystrokes.length ? keystrokes[i + 1]!.pos : finalLen));
  if (lens[lens.length - 1]! < expected.length * 0.98) return null;           // an unfinished run cannot race
  const finishMs = times[times.length - 1]!;
  if (finishMs <= 0) return null;
  return { label, kind: 'self', text: expected, wpm: (expected.length / 5) / (finishMs / 60000), finishMs, positionAt: positionFromPoints(times, lens) };
}

/** A calibrated bot: natural-looking per-key jitter and word pauses, scaled so its average speed is exactly `wpm`. */
export function botGhost(text: string, wpm: number, rng: Rng, jitter = 0.25): GhostRun {
  const mean = 12000 / wpm;
  const delays = Array.from({ length: text.length }, (_, i) => Math.max(0.3 * mean, mean * (1 + jitter * gauss(rng))) + (text[i] === ' ' ? 0.3 * mean : 0));
  const want = (text.length - 1) * mean;
  const have = delays.slice(1).reduce((s, v) => s + v, 0) || 1;
  const times: number[] = [0];
  for (let i = 1; i < delays.length; i++) times.push(times[i - 1]! + (delays[i]! * want) / have);
  const lens = times.map((_, i) => i + 1);
  return { label: `Bot at ${Math.round(wpm)} WPM`, kind: 'bot', text, wpm, finishMs: times[times.length - 1]!, positionAt: positionFromPoints(times, lens) };
}

/** Best clean run (highest effective WPM) and most recent run among stored sessions that are long enough to race. */
export function pickGhosts(records: SessionRecordLike[]): { best: GhostRun | null; last: GhostRun | null } {
  const ok = records.filter((r) => r.expected.length >= 40 && r.keystrokes.length >= 20 && r.scenario !== 'race-lost-flag'
    && checkSession({ keystrokes: r.keystrokes, metrics: r.metrics, blockedSynthetic: 0 }).length === 0);
  const build = (r: SessionRecordLike, label: string) => ghostFromKeystrokes(label, r.expected, r.keystrokes, r.typed.length);
  const sorted = [...ok].sort((a, b) => b.metrics.effectiveWpm - a.metrics.effectiveWpm);
  let best: GhostRun | null = null;
  for (const r of sorted) { best = build(r, `Your best run (${Math.round(r.metrics.netWpm)} WPM)`); if (best) break; }
  let last: GhostRun | null = null;
  for (const r of [...ok].sort((a, b) => b.t - a.t)) { last = build(r, `Your last run (${Math.round(r.metrics.netWpm)} WPM)`); if (last) break; }
  return { best, last };
}

export interface RaceOutcome { won: boolean; marginMs: number; reason: string }
/** The user wins by finishing first with at least 90% final accuracy. */
export function raceOutcome(user: { finished: boolean; finishMs: number; netAccuracy: number }, ghost: GhostRun): RaceOutcome {
  if (!user.finished) return { won: false, marginMs: 0, reason: 'You did not finish the text.' };
  const margin = ghost.finishMs - user.finishMs;
  if (user.netAccuracy < 0.9) return { won: false, marginMs: margin, reason: `Accuracy was ${(user.netAccuracy * 100).toFixed(0)}%; you need 90% to win.` };
  return margin > 0 ? { won: true, marginMs: margin, reason: `You won by ${(margin / 1000).toFixed(1)} s.` } : { won: false, marginMs: margin, reason: `${ghost.label} was ${(-margin / 1000).toFixed(1)} s faster.` };
}

const ORD = ['1st', '2nd', '3rd', '4th', '5th'];
/** Race against several bots at once: your place is how many finished before you. You win by being first with 90%+ accuracy. */
export function packOutcome(user: { finished: boolean; finishMs: number; netAccuracy: number }, ghosts: GhostRun[]): RaceOutcome & { place: number } {
  const n = ghosts.length;
  if (!user.finished) return { won: false, marginMs: 0, reason: 'You did not finish the text.', place: n + 1 };
  const place = 1 + ghosts.filter((g) => g.finishMs < user.finishMs).length;
  const margin = Math.min(...ghosts.map((g) => g.finishMs)) - user.finishMs;
  if (place === 1 && user.netAccuracy < 0.9) return { won: false, marginMs: margin, reason: `You were first, but accuracy was ${(user.netAccuracy * 100).toFixed(0)}%; you need 90% to win.`, place };
  if (place === 1) return { won: true, marginMs: margin, reason: `You beat all ${n} bots by ${(margin / 1000).toFixed(1)} s.`, place };
  return { won: false, marginMs: margin, reason: `You finished ${ORD[place - 1] ?? `${place}th`} of ${n + 1}.`, place };
}
