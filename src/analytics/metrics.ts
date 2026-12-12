import type { Keystroke, Metrics } from '../core/types.ts';

/** Effective WPM = net WPM * rawAccuracy^ACC_EXPONENT. Raise the exponent to punish sloppiness harder. */
export const ACC_EXPONENT = 2;
/** Gaps longer than this are pauses (thinking/looking away), not rhythm, so they are excluded from timing stats. */
export const PAUSE_MS = 2000;
export const BURST_WINDOW = 10;

export const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
export function median(a: number[]): number {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
export const mad = (a: number[]) => { const m = median(a); return median(a.map((v) => Math.abs(v - m))); };
export function std(a: number[]): number {
  if (a.length < 2) return 0;
  const mu = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - mu) ** 2, 0) / (a.length - 1));
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface MetricsInput {
  keystrokes: Keystroke[];
  expected: string;
  typed: string;
  startT: number | null;
  endT: number | null;
}

export function computeMetrics(inp: MetricsInput): Metrics {
  const chars = inp.keystrokes.filter((k) => k.kind !== 'backspace');
  const errs = chars.filter((k) => !k.correct);
  const durationMs = inp.startT !== null && inp.endT !== null ? Math.max(0, inp.endT - inp.startT) : 0;
  const minutes = durationMs / 60000;

  let finalCorrect = 0;
  for (let i = 0; i < inp.typed.length; i++) if (inp.typed[i] === inp.expected[i]) finalCorrect++;
  const uncorrectedErrors = inp.typed.length - finalCorrect;

  const rawAccuracy = chars.length ? (chars.length - errs.length) / chars.length : 1;
  const netAccuracy = inp.typed.length ? finalCorrect / inp.typed.length : 1;

  const grossWpm = minutes > 0 ? chars.length / 5 / minutes : 0;
  const netWpm = minutes > 0 ? Math.max(0, grossWpm - uncorrectedErrors / minutes) : 0;
  const effectiveWpm = netWpm * rawAccuracy ** ACC_EXPONENT;

  const lat = chars.map((k) => k.latency).filter((v): v is number => v !== null && v <= PAUSE_MS);
  const muLat = mean(lat);
  const consistencyCv = muLat > 0 ? std(lat) / muLat : 0;
  const consistency = lat.length >= 5 ? Math.round(100 * (1 - clamp(consistencyCv / 1.5, 0, 1))) : 0;
  const medLat = lat.length ? median(lat) : null;
  const rhythm = lat.length >= 5 && medLat ? Math.round(100 * (1 - clamp(mad(lat) / medLat / 0.75, 0, 1))) : 0;

  // Best window of BURST_WINDOW consecutive, all-correct characters.
  let burstWpm = 0;
  for (let j = 0; j + BURST_WINDOW <= chars.length; j++) {
    const w = chars.slice(j, j + BURST_WINDOW);
    if (w.some((k) => !k.correct)) continue;
    const dt = w[w.length - 1]!.t - w[0]!.t;
    if (dt > 0 && dt <= PAUSE_MS * (BURST_WINDOW - 1)) {
      burstWpm = Math.max(burstWpm, ((BURST_WINDOW - 1) / 5) / (dt / 60000));
    }
  }

  const corr = inp.keystrokes.filter((k) => k.corrected && typeof k.correctionMs === 'number').map((k) => k.correctionMs!);

  // Fatigue: speed ~ 1/median latency; compare 2nd half to 1st half.
  let fatigueDriftPct: number | null = null;
  if (chars.length >= 20) {
    const half = chars.length >> 1;
    const a = chars.slice(0, half).map((k) => k.latency).filter((v): v is number => v !== null && v <= PAUSE_MS);
    const b = chars.slice(half).map((k) => k.latency).filter((v): v is number => v !== null && v <= PAUSE_MS);
    if (a.length >= 5 && b.length >= 5 && median(b) > 0) fatigueDriftPct = (median(a) / median(b) - 1) * 100;
  }

  return {
    durationMs, keystrokes: chars.length, errors: errs.length, uncorrectedErrors,
    grossWpm, netWpm, effectiveWpm, rawAccuracy, netAccuracy,
    consistencyCv, consistency, rhythm, burstWpm,
    errorsPer100: chars.length ? (errs.length / chars.length) * 100 : 0,
    correctionMs: corr.length ? mean(corr) : null,
    fatigueDriftPct, medianLatencyMs: medLat,
  };
}
