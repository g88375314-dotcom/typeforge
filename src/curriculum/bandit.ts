import { frequency, isTrainable } from '../model/freq.ts';
import { ERROR_COST_MS, POP_BASE_MS, type ItemStat, type LearnerModel } from '../model/learner.ts';
import { madSigma } from '../model/stats.ts';
import { betaSample, gauss, type Rng } from '../util/rand.ts';

export interface BanditPick { id: string; sampledCost: number; expectedCost: number; exploring: boolean }

const PRIOR_K = 8;

/** One Thompson draw of "how much does this item cost the user per 1000 characters?" from its posteriors. */
export function sampleCost(model: LearnerModel, it: ItemStat, baseMs: number, g: number, rng: Rng): number {
  const est = model.estimate(it);
  const sigma = Math.max(madSigma(it.samples), 0.25 * est.ms);
  const ms = est.ms + gauss(rng) * (sigma / Math.sqrt(it.msN + PRIOR_K));         // uncertainty in the mean time
  const theta = betaSample(it.a, it.b, rng);                                         // uncertainty in the error rate
  const expected = baseMs * (it.priorMs / POP_BASE_MS);
  return frequency(it.id) * (Math.max(0, ms - expected) + Math.max(0, theta - g) * ERROR_COST_MS);
}

/**
 * Multi-armed bandit by Thompson sampling: draw a plausible cost for every item from its posterior and
 * practise the k items whose draws are highest. Confident weaknesses win almost always (exploit), while items
 * with few observations occasionally win because their posterior is wide (explore).
 */
export function thompsonSelect(model: LearnerModel, opts: { k: number; rng: Rng; cats?: string[]; exclude?: Set<string>; minN?: number }): BanditPick[] {
  const base = model.baselineMs();
  const g = model.globalErrorRate();
  const expectedRank = new Map(model.weaknesses({ limit: 500, cats: opts.cats, minN: opts.minN ?? 2 }).map((w, i) => [w.id, { rank: i, cost: w.score }]));
  const draws: BanditPick[] = [];
  for (const it of model.items.values()) {
    if (!isTrainable(it.id) || it.n < (opts.minN ?? 2)) continue;
    if (opts.cats && !opts.cats.includes(it.cat)) continue;
    if (opts.exclude?.has(it.id)) continue;
    const e = expectedRank.get(it.id);
    draws.push({ id: it.id, sampledCost: sampleCost(model, it, base, g, opts.rng), expectedCost: e?.cost ?? 0, exploring: false });
  }
  draws.sort((a, b) => b.sampledCost - a.sampledCost);
  const picks = draws.slice(0, opts.k);
  for (const p of picks) p.exploring = (expectedRank.get(p.id)?.rank ?? 999) >= opts.k;
  return picks;
}
