import type { Metrics } from '../core/types.ts';
import type { Layout } from '../input/layouts.ts';
import { POP_BASE_MS, type LearnerModel, type Pattern } from '../model/learner.ts';
import { proposePlan, type CoursePlan } from './plan.ts';
import type { PlacementResult, SkippedStage } from './engine.ts';

export type HeatLevel = 'strong' | 'good' | 'ok' | 'weak' | 'unknown';
export interface KeyHeat { code: string; char: string; finger: string; level: HeatLevel; ms: number | null; errRate: number | null; n: number; row: number; x: number; width: number }
export interface FingerStat { finger: string; name: string; ms: number | null; errRate: number | null; n: number; rel: number | null }
export interface WeakItem { id: string; title: string; msLostPer1000: number; why: string[] }

export interface PlacementReport {
  t: number; layoutId: string; provisional: true;
  rating: number; tier: string;
  wpm: { net: number; gross: number; effective: number; burst: number };
  accuracy: { raw: number; net: number; slowPass: number | null };
  consistency: number; rhythm: number;
  fingers: FingerStat[]; keys: KeyHeat[];
  weakest: WeakItem[]; strengths: string[]; patterns: Pattern[];
  plan: CoursePlan;
  itemsDone: number; secondsSpent: number; skipped: SkippedStage[];
}

export const FINGER_NAME: Record<string, string> = { L5: 'Left pinky', L4: 'Left ring', L3: 'Left middle', L2: 'Left index', R2: 'Right index', R3: 'Right middle', R4: 'Right ring', R5: 'Right pinky', TH: 'Thumbs' };
const FINGER_ORDER = ['L5', 'L4', 'L3', 'L2', 'R2', 'R3', 'R4', 'R5', 'TH'];

/** Provisional rating (Stage 5 replaces it with a Glicko-style rating that carries uncertainty). */
export const provisionalRating = (effectiveWpm: number) => Math.max(0, Math.round(400 + 22 * effectiveWpm));

const TIERS: [string, number][] = [['Novice', 0], ['Apprentice', 900], ['Skilled', 1300], ['Expert', 1700], ['Master', 2100], ['Grandmaster', 2500]];
export function tierFor(rating: number): string {
  let i = 0;
  while (i + 1 < TIERS.length && rating >= TIERS[i + 1]![1]) i++;
  if (i === TIERS.length - 1) return TIERS[i]![0];
  const lo = TIERS[i]![1], hi = TIERS[i + 1]![1];
  const third = Math.min(2, Math.floor(((rating - lo) / (hi - lo)) * 3));
  return `${TIERS[i]![0]} ${['III', 'II', 'I'][third]}`;
}

const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/** Per-key heat for the keyboard map: how each key compares with what is expected for this user. */
export function keyHeat(model: LearnerModel, layout: Layout): KeyHeat[] {
  const base = model.baselineMs();
  const g = model.globalErrorRate();
  return layout.keys.map((k) => {
    const id = `key:${k.base === ' ' ? 'space' : k.base}`;
    const it = model.items.get(id);
    const width = k.code === 'Space' ? 6 : 1;
    const common = { code: k.code, char: k.base, finger: k.finger, row: k.row, x: k.x, width };
    if (!it || it.n < 3) return { ...common, level: 'unknown' as HeatLevel, ms: null, errRate: it ? it.errs / it.n : null, n: it?.n ?? 0 };
    const est = model.estimate(it);
    const rel = est.ms / (base * (it.priorMs / POP_BASE_MS));
    const cost = rel - 1 + (est.errMean - g) * 5;
    const level: HeatLevel = cost < -0.06 && it.n >= 5 ? 'strong' : cost < 0.1 ? 'good' : cost < 0.35 ? 'ok' : 'weak';
    return { ...common, level, ms: Math.round(est.ms), errRate: est.errMean, n: it.n };
  });
}

function fingerStats(model: LearnerModel): FingerStat[] {
  const base = model.baselineMs();
  return FINGER_ORDER.map((f) => {
    const it = model.items.get(`finger:${f}`);
    if (!it || it.n < 3) return { finger: f, name: FINGER_NAME[f]!, ms: null, errRate: null, n: it?.n ?? 0, rel: null };
    const est = model.estimate(it);
    return { finger: f, name: FINGER_NAME[f]!, ms: Math.round(est.ms), errRate: est.errMean, n: it.n, rel: est.ms / (base * (it.priorMs / POP_BASE_MS)) };
  });
}

export function buildReport(inp: {
  model: LearnerModel; results: PlacementResult[]; skipped: SkippedStage[]; layout: Layout; startedAt: number; finishedAt: number;
}): PlacementReport {
  const { model, results } = inp;
  const natural = results.filter((r) => r.scenario === 'prose' || r.scenario === 'words');
  const pool: Metrics[] = (natural.length ? natural : results.filter((r) => r.scenario !== 'burst' && r.scenario !== 'slow')).map((r) => r.metrics);
  const burst = results.filter((r) => r.scenario === 'burst').map((r) => r.metrics);
  const slow = results.filter((r) => r.scenario === 'slow').map((r) => r.metrics);

  const effective = mean(pool.map((m) => m.effectiveWpm));
  const rating = provisionalRating(effective);
  const fingers = fingerStats(model);
  const g = model.globalErrorRate();

  const weakest: WeakItem[] = model.weaknesses({ limit: 5, minN: 3, cats: ['key', 'bigram', 'trigram', 'word', 'shift', 'punct', 'number', 'double'] })
    .filter((w) => w.score > 0)
    .map((w) => { const ex = model.explain(w.id); return { id: w.id, title: ex?.title ?? w.id, msLostPer1000: Math.round(w.score), why: ex?.lines ?? [] }; });

  const strengths: string[] = [];
  for (const f of fingers) if (f.rel !== null && f.rel < 0.95 && (f.errRate ?? 1) < g && f.n >= 15) strengths.push(`${f.name} is fast and accurate (${f.ms} ms per key).`);
  const rawAcc = mean(pool.map((m) => m.rawAccuracy));
  if (pool.length && rawAcc >= 0.97) strengths.push(`Excellent accuracy: ${(rawAcc * 100).toFixed(1)}% of keystrokes were correct.`);
  const cons = Math.round(mean(pool.map((m) => m.consistency)));
  if (cons >= 70) strengths.push(`Steady rhythm (consistency ${cons}/100).`);

  const plan = proposePlan(model, rawAcc || 1, cons);
  return {
    t: inp.finishedAt, layoutId: inp.layout.id, provisional: true,
    rating, tier: tierFor(rating),
    wpm: { net: mean(pool.map((m) => m.netWpm)), gross: mean(pool.map((m) => m.grossWpm)), effective, burst: burst.length ? Math.max(...burst.map((m) => m.burstWpm || m.netWpm)) : 0 },
    accuracy: { raw: rawAcc, net: mean(pool.map((m) => m.netAccuracy)), slowPass: slow.length ? mean(slow.map((m) => m.rawAccuracy)) : null },
    consistency: cons, rhythm: Math.round(mean(pool.map((m) => m.rhythm))),
    fingers, keys: keyHeat(model, inp.layout),
    weakest, strengths, patterns: model.patterns().slice(0, 6), plan,
    itemsDone: results.length, secondsSpent: Math.round((inp.finishedAt - inp.startedAt) / 1000), skipped: inp.skipped,
  };
}
