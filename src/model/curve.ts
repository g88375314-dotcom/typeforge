import { clamp } from './stats.ts';

/** Power law of practice: y = a * x^(-b) (y = cost such as ms/key; x = session number >= 1). */
export interface PowerFit { a: number; b: number; r2: number }

export function fitPowerLaw(points: { x: number; y: number }[]): PowerFit | null {
  const p = points.filter((q) => q.x >= 1 && q.y > 0);
  if (p.length < 4) return null;
  const lx = p.map((q) => Math.log(q.x)), ly = p.map((q) => Math.log(q.y));
  const n = p.length;
  const mx = lx.reduce((s, v) => s + v, 0) / n, my = ly.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (lx[i]! - mx) * (ly[i]! - my); sxx += (lx[i]! - mx) ** 2; syy += (ly[i]! - my) ** 2; }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return { a: Math.exp(my - slope * mx), b: -slope, r2: syy === 0 ? 1 : clamp((sxy * sxy) / (sxx * syy), 0, 1) };
}

export const predict = (f: PowerFit, x: number) => f.a * x ** -f.b;

/** Sessions (x) at which the fitted curve reaches `target`; null if it never will (b <= 0 or already there). */
export function xToReach(f: PowerFit, target: number): number | null {
  if (f.b <= 0 || target <= 0) return null;
  return (f.a / target) ** (1 / f.b);
}

/** Plateau: the latest window improved by less than minRelGain over the window before it (lower y is better). */
export function isPlateau(ys: number[], window = 5, minRelGain = 0.01): boolean {
  if (ys.length < window * 2) return false;
  const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
  const prev = avg(ys.slice(-2 * window, -window));
  const last = avg(ys.slice(-window));
  return prev > 0 && (prev - last) / prev < minRelGain;
}
