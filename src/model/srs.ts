/**
 * FSRS-style spaced repetition (power-law forgetting curve, stability + difficulty).
 * The constants below are plausible defaults in the FSRS family, NOT the official trained weights;
 * they are exposed so they can be tuned from real data (see docs, Stage 8).
 */
export interface SrsState { s: number; d: number; due: number; last: number; reps: number; lapses: number }
export type Grade = 1 | 2 | 3 | 4; // again, hard, good, easy

export const DECAY = -0.5;
export const FACTOR = 19 / 81;
export const TARGET_RETENTION = 0.9;
const DAY = 86_400_000;
const W = { s0: [0.49, 1.4, 3.7, 13.8], d0: 5.16, dStep: 1.23, dMove: 0.9, dRevert: 0.03,
  g: 1.6, h: 0.14, k: 1.05, hardPen: 0.5, easyBonus: 1.8, f: 2.2, fd: 0.07, fs: 0.36, fr: 1.7 };

export const retrievability = (elapsedDays: number, s: number) => (1 + (FACTOR * elapsedDays) / s) ** DECAY;
export const intervalDays = (s: number, r = TARGET_RETENTION) => (s / FACTOR) * (r ** (1 / DECAY) - 1);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const d0 = (g: Grade) => clamp(W.d0 - (g - 3) * W.dStep, 1, 10);

export function initSrs(grade: Grade, now: number): SrsState {
  const s = W.s0[grade - 1]!;
  return { s, d: d0(grade), last: now, due: now + intervalDays(s) * DAY, reps: 1, lapses: grade === 1 ? 1 : 0 };
}

export function reviewSrs(st: SrsState, grade: Grade, now: number): SrsState {
  const elapsed = Math.max(0, (now - st.last) / DAY);
  const r = retrievability(elapsed, st.s);
  let s: number;
  if (grade === 1) {
    s = Math.min(st.s, W.f * st.d ** -W.fd * ((st.s + 1) ** W.fs - 1) * Math.exp(W.fr * (1 - r)));
  } else {
    const mod = grade === 2 ? W.hardPen : grade === 4 ? W.easyBonus : 1;
    s = st.s * (1 + Math.exp(W.g) * (11 - st.d) * st.s ** -W.h * (Math.exp(W.k * (1 - r)) - 1) * mod);
  }
  s = Math.max(0.05, s);
  const dRaw = clamp(st.d - W.dMove * (grade - 3), 1, 10);
  const d = clamp(W.dRevert * d0(3) + (1 - W.dRevert) * dRaw, 1, 10);
  return { s, d, last: now, due: now + intervalDays(s) * DAY, reps: st.reps + 1, lapses: st.lapses + (grade === 1 ? 1 : 0) };
}
