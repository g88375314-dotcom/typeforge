import type { Keystroke } from '../core/types.ts';
import { PAUSE_MS } from './metrics.ts';
import { keyForChar, type Layout } from '../input/layouts.ts';
import { median } from '../model/stats.ts';
import type { KeyHeat } from '../placement/report.ts';

const chars = (ks: Keystroke[]) => ks.filter((k) => k.kind !== 'backspace');
const validGap = (ks: Keystroke[], i: number): number | null => {
  const k = ks[i]!;
  return k.latency !== null && k.latency <= PAUSE_MS && ks[i - 1]?.kind !== 'backspace' ? k.latency : null;
};

/** Rolling speed (correct characters only) sampled once a second. */
export interface WpmPoint { sec: number; wpm: number }
export function wpmSeries(ks: Keystroke[], windowMs = 5000, stepMs = 1000): WpmPoint[] {
  const c = chars(ks);
  if (c.length < 2) return [];
  const t0 = c[0]!.t, total = c[c.length - 1]!.t - t0;
  const out: WpmPoint[] = [];
  for (let T = stepMs; T < total + stepMs; T += stepMs) {
    const w = Math.min(windowMs, T);
    const n = c.filter((k) => k.correct && k.t - t0 > T - w && k.t - t0 <= T).length;
    out.push({ sec: T / 1000, wpm: n / 5 / (w / 60000) });
  }
  return out;
}

/** Gaps between keys: the rhythm graph. Long pauses and the key after a backspace are left out. */
export interface GapPoint { i: number; gap: number; ok: boolean }
export function gapSeries(ks: Keystroke[]): GapPoint[] {
  const out: GapPoint[] = [];
  ks.forEach((k, i) => { if (k.kind === 'backspace') return; const g = validGap(ks, i); if (g !== null) out.push({ i: out.length, gap: g, ok: k.correct }); });
  return out;
}

export function keyErrorCounts(ks: Keystroke[]): Map<string, { n: number; errs: number }> {
  const m = new Map<string, { n: number; errs: number }>();
  for (const k of chars(ks)) { if (k.expected === null) continue; const key = k.expected.toLowerCase(); const e = m.get(key) ?? { n: 0, errs: 0 }; e.n++; if (!k.correct) e.errs++; m.set(key, e); }
  return m;
}

export interface FingerRow { finger: string; n: number; errs: number; accuracy: number; medianMs: number | null }
export function fingerBreakdown(ks: Keystroke[], layout: Layout): FingerRow[] {
  const acc = new Map<string, { n: number; errs: number; ms: number[] }>();
  ks.forEach((k, i) => {
    if (k.kind === 'backspace' || k.expected === null) return;
    const f = keyForChar(layout, k.expected)?.key.finger;
    if (!f) return;
    const e = acc.get(f) ?? { n: 0, errs: 0, ms: [] };
    e.n++; if (!k.correct) e.errs++; else { const g = validGap(ks, i); if (g !== null) e.ms.push(g); }
    acc.set(f, e);
  });
  return ['L5', 'L4', 'L3', 'L2', 'R2', 'R3', 'R4', 'R5', 'TH'].filter((f) => acc.has(f)).map((f) => { const e = acc.get(f)!; return { finger: f, n: e.n, errs: e.errs, accuracy: e.n ? 1 - e.errs / e.n : 1, medianMs: e.ms.length ? median(e.ms) : null }; });
}

export interface PairRow { pair: string; n: number; errs: number; medianMs: number | null }
/** Letter pairs in this run: slowest by median gap, and most error-prone. */
export function pairStats(ks: Keystroke[], expected: string): { slowest: PairRow[]; errorProne: PairRow[] } {
  const acc = new Map<string, { n: number; errs: number; ms: number[] }>();
  ks.forEach((k, i) => {
    if (k.kind === 'backspace' || k.expected === null || k.pos < 1) return;
    const a = expected[k.pos - 1]!, b = k.expected;
    if (!/\p{L}/u.test(a) || !/\p{L}/u.test(b)) return;
    const pair = (a + b).toLowerCase();
    const e = acc.get(pair) ?? { n: 0, errs: 0, ms: [] };
    e.n++; if (!k.correct) e.errs++; else { const g = validGap(ks, i); if (g !== null) e.ms.push(g); }
    acc.set(pair, e);
  });
  const rows: PairRow[] = [...acc].map(([pair, e]) => ({ pair, n: e.n, errs: e.errs, medianMs: e.ms.length ? median(e.ms) : null }));
  return {
    slowest: rows.filter((r) => r.medianMs !== null && r.n >= 2).sort((a, b) => b.medianMs! - a.medianMs!).slice(0, 5),
    errorProne: rows.filter((r) => r.errs > 0).sort((a, b) => b.errs - a.errs || b.n - a.n).slice(0, 5),
  };
}

/** Frames for replaying a run: what was typed after each keystroke. */
export interface ReplayFrame { t: number; typed: string; wrong: boolean }
export function replayFrames(expected: string, ks: Keystroke[], finalLen = expected.length): ReplayFrame[] {
  if (!ks.length) return [];
  const t0 = ks[0]!.t;
  const typed: string[] = [];
  const frames: ReplayFrame[] = [{ t: 0, typed: '', wrong: false }];
  ks.forEach((k, i) => {
    const lenAfter = i + 1 < ks.length ? ks[i + 1]!.pos : finalLen;
    let wrong = false;
    if (k.kind === 'backspace') typed.pop();
    else if (k.char !== null) {
      wrong = !k.correct;
      if (lenAfter > k.pos) { typed.length = k.pos; typed[k.pos] = k.char; }
    }
    frames.push({ t: Math.max(0, k.t - t0), typed: typed.join(''), wrong });
  });
  return frames;
}
export function frameAt(frames: ReplayFrame[], ms: number): ReplayFrame {
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (frames[mid]!.t <= ms) lo = mid; else hi = mid - 1; }
  return frames[lo]!;
}

/** Keyboard error heat map for one run. */
export function sessionKeyHeat(ks: Keystroke[], layout: Layout): KeyHeat[] {
  const counts = keyErrorCounts(ks);
  return layout.keys.map((k) => {
    const e = counts.get(k.base.toLowerCase());
    const width = k.code === 'Space' ? 6 : 1;
    const common = { code: k.code, char: k.base, finger: k.finger, row: k.row, x: k.x, width };
    if (!e || e.n === 0) return { ...common, level: 'unknown' as const, ms: null, errRate: null, n: 0 };
    const rate = e.errs / e.n;
    const level = e.errs === 0 ? (e.n >= 3 ? 'strong' : 'good') : rate >= 0.2 || e.errs >= 3 ? 'weak' : rate >= 0.08 ? 'ok' : 'good';
    return { ...common, level, ms: null, errRate: rate, n: e.n };
  });
}
