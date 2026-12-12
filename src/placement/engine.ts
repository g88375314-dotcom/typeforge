import type { Metrics } from '../core/types.ts';
import { layoutById, type Layout } from '../input/layouts.ts';
import type { TypingSession } from '../input/session.ts';
import { frequency } from '../model/freq.ts';
import type { LearnerModel } from '../model/learner.ts';
import { madSigma } from '../model/stats.ts';
import { coverageOf } from './coverage.ts';
import { buildStages, type StageDef, type StageId } from './pools.ts';
import { buildReport, type PlacementReport } from './report.ts';

export interface PlacementOptions {
  layout?: Layout; includeCode?: boolean; customText?: string;
  rng?: () => number; now?: () => number;
  /** Stop a stage when this share of its focus items has a tight speed estimate (default 0.85). */
  confidence?: number;
}
export interface PlacementItem { stage: StageId; stageName: string; text: string; instruction: string; scenario: string; kind: 'adaptive' | 'fixed'; infoPerKey: number }
export interface PlacementResult { stage: StageId; text: string; scenario: string; metrics: Metrics; t: number }
export interface SkippedStage { id: StageId; name: string; reason: string }
export interface StepResult { accepted: boolean; reason?: string; metrics?: Metrics; done: boolean; stageEnded?: string }

/** An item's speed is "decided" once its relative standard error is below this (about 7-10 clean timings). */
export const SE_DECIDED = 0.1;
export const DEFAULT_CONFIDENCE = 0.85;
const PRIOR_N = 20;      // pseudo-observations behind each error prior (see learner.ts)
const PRIOR_K = 8;       // pseudo-observations behind each speed prior

/**
 * Expected information gain (nats) per keystroke from typing `text` next.
 * For each skill item the learner model is uncertain about, one more batch of c observations shrinks the
 * posterior variance: error rate  Var ~ p(1-p)/(N+1)   and speed  Var ~ sigma^2/(n+K)  (both precision-additive),
 * so the Gaussian-approximation gain is 0.5*ln(var_before/var_after) = 0.5*ln((N+c+1)/(N+1)) (+ same for speed).
 * Gains are weighted by log(1+frequency): learning about common items matters more than rare ones.
 */
export function infoPerKey(model: LearnerModel, cov: Map<string, number>, length: number): number {
  let total = 0;
  for (const [id, c] of cov) {
    const it = model.items.get(id);
    const N = it ? it.a + it.b : PRIOR_N;
    const msN = it ? it.msN : 0;
    const f = frequency(id);
    const w = f > 0 ? Math.log(1 + f) : id.startsWith('finger:') ? 2 : 0.3;
    const gain = 0.5 * Math.log((N + c + 1) / (N + 1)) + 0.5 * Math.log((msN + PRIOR_K + c) / (msN + PRIOR_K));
    total += w * gain;
  }
  return length ? total / length : 0;
}

export class PlacementEngine {
  readonly stages: StageDef[];
  readonly results: PlacementResult[] = [];
  readonly skipped: SkippedStage[] = [];
  private readonly model: LearnerModel;
  private readonly layout: Layout;
  private readonly rng: () => number;
  private readonly confTarget: number;
  private readonly focus = new Map<StageId, string[]>();
  private readonly now: () => number;
  private stageIdx = 0;
  private inStage = 0;
  private easyStreak = 0;
  private used = new Set<string>();
  private cur: PlacementItem | null = null;
  private readonly warm: boolean;       // model already had data when the test began (a retake)
  private startedAt: number;
  private finishedAt: number | null = null;
  private fixedCursor = 0;
  done = false;

  constructor(model: LearnerModel, opts: PlacementOptions = {}) {
    this.model = model;
    this.layout = opts.layout ?? layoutById('qwerty');
    this.rng = opts.rng ?? Math.random;
    this.confTarget = opts.confidence ?? DEFAULT_CONFIDENCE;
    this.now = opts.now ?? (() => Date.now());
    this.warm = model.sessions > 0;
    this.startedAt = this.now();
    this.stages = buildStages({ includeCode: !!opts.includeCode, customText: opts.customText });
    for (const st of this.stages) if (st.kind === 'adaptive') this.focus.set(st.id, this.focusItems(st));
    this.enterStage();
  }

  get stage(): StageDef | null { return this.stages[this.stageIdx] ?? null; }
  current(): PlacementItem | null { return this.done ? null : this.cur; }

  /** The most frequent trainable items a stage exists to measure (what "confident about this stage" is judged on). */
  private focusItems(st: StageDef): string[] {
    const cov = new Map<string, number>();
    for (const t of st.pool) for (const [id, c] of coverageOf(t, this.layout)) cov.set(id, (cov.get(id) ?? 0) + c);
    const cats = st.id <= 2 ? ['key'] : st.id === 3 ? ['bigram', 'trigram'] : st.id === 4 ? ['word'] : st.id === 5 ? ['punct', 'shift'] : st.id === 6 ? ['number', 'punct'] : ['key'];
    const k = st.id === 7 || st.id === 8 ? 18 : st.id === 1 ? 10 : st.id === 2 ? 20 : 10;
    return [...cov.keys()].filter((id) => cats.includes(id.slice(0, id.indexOf(':'))) && frequency(id) > 0)
      .sort((a, b) => frequency(b) - frequency(a)).slice(0, k);
  }

  /** Share of a stage's focus items whose speed estimate is already tight. */
  stageConfidence(st: StageDef): number {
    const ids = this.focus.get(st.id) ?? [];
    if (!ids.length) return 1;
    let decided = 0;
    for (const id of ids) {
      const it = this.model.items.get(id);
      if (!it || it.msN < 5) continue;
      const est = this.model.estimate(it);
      const sigma = Math.max(madSigma(it.samples), 0.25 * est.ms);
      if (sigma / est.ms / Math.sqrt(it.msN) <= SE_DECIDED) decided++;
    }
    return decided / ids.length;
  }

  private score(text: string): number { return infoPerKey(this.model, coverageOf(text, this.layout), text.length); }

  private pickBest(st: StageDef): { text: string; ipk: number } | null {
    let best: { text: string; ipk: number } | null = null;
    for (const text of st.pool) {
      if (this.used.has(text)) continue;
      const ipk = this.score(text) * (1 + 1e-6 * this.rng());          // random tie-break
      if (!best || ipk > best.ipk) best = { text, ipk };
    }
    return best;
  }

  /** Move to the next stage that still has something worth asking; stops early when confident. */
  private enterStage(): void {
    while (this.stageIdx < this.stages.length) {
      const st = this.stages[this.stageIdx]!;
      this.inStage = 0; this.easyStreak = 0; this.fixedCursor = 0;
      if (st.kind === 'adaptive') {
        const best = this.pickBest(st);
        if (!best) { this.stageIdx++; continue; }
        // Real sentences (stage 7) always run: they anchor the natural-speed numbers in the report.
        if (this.warm && st.id !== 7 && this.stageConfidence(st) >= this.confTarget) {
          this.skipped.push({ id: st.id, name: st.name, reason: 'Already confident about this area' });
          this.stageIdx++; continue;
        }
        this.cur = this.makeItem(st, best.text, best.ipk);
      } else {
        this.cur = this.makeItem(st, st.pool[0]!, 0);
      }
      return;
    }
    this.finish();
  }

  private makeItem(st: StageDef, text: string, ipk: number): PlacementItem {
    this.used.add(text);
    return { stage: st.id, stageName: st.name, text, instruction: st.instruction, scenario: st.scenario, kind: st.kind, infoPerKey: ipk };
  }

  /** Feed a finished typing session for the current item. */
  submit(session: TypingSession): StepResult {
    const item = this.cur;
    if (this.done || !item) return { accepted: false, reason: 'The test is already finished.', done: true };
    if (session.blockedSynthetic > 0) return { accepted: false, reason: 'Automated input was detected. Please type the text yourself.', done: false };
    if (!session.finished) return { accepted: false, reason: 'Finish the text first.', done: false };

    const metrics = session.metrics();
    this.model.ingestSession(session, { scenario: item.scenario, now: this.now() });
    this.results.push({ stage: item.stage, text: item.text, scenario: item.scenario, metrics, t: this.now() });
    this.inStage++;

    const st = this.stage!;
    let stageEnded: string | undefined;
    if (st.kind === 'adaptive') {
      const easy = metrics.netWpm >= 45 && metrics.rawAccuracy >= 0.97;
      this.easyStreak = easy ? this.easyStreak + 1 : 0;
      const earlyEasy = st.id <= 2 && this.easyStreak >= 2 && this.inStage >= st.min;
      const best = this.pickBest(st);
      const confident = this.inStage >= st.min && this.stageConfidence(st) >= this.confTarget;
      if (this.inStage >= st.max || !best || confident || earlyEasy) {
        stageEnded = earlyEasy ? 'You are clearly beyond this level' : confident ? 'Confident about this area' : 'Stage complete';
        this.stageIdx++; this.enterStage();
      } else {
        this.cur = this.makeItem(st, best.text, best.ipk);
      }
    } else {
      this.fixedCursor++;
      if (this.fixedCursor >= st.pool.length) { stageEnded = 'Stage complete'; this.stageIdx++; this.enterStage(); }
      else this.cur = this.makeItem(st, st.pool[this.fixedCursor]!, 0);
    }
    return { accepted: true, metrics, done: this.done, stageEnded };
  }

  /** User chose to skip the current stage. */
  skipStage(): void {
    const st = this.stage;
    if (this.done || !st) return;
    this.skipped.push({ id: st.id, name: st.name, reason: 'Skipped by you' });
    this.stageIdx++; this.enterStage();
  }

  /** User chose to stop now and see the report. */
  stopNow(): void { if (!this.done) this.finish(); }

  private finish(): void { this.done = true; this.cur = null; this.finishedAt = this.now(); }

  progress(): { stageNumber: number; stageCount: number; itemsDone: number; itemsLeftEstimate: number; secondsLeftEstimate: number } {
    const skippedIds = new Set(this.skipped.map((s) => s.id));
    const active = this.stages.filter((s) => !skippedIds.has(s.id) || s.id === this.stage?.id);
    const stageNumber = this.stage ? Math.max(1, active.findIndex((s) => s.id === this.stage!.id) + 1) : active.length;
    let left = 0;
    for (let i = this.stageIdx; i < this.stages.length; i++) {
      const st = this.stages[i]!;
      if (skippedIds.has(st.id)) continue;
      const typical = st.kind === 'fixed' ? st.max : Math.ceil((st.min + st.max) / 2);
      left += i === this.stageIdx ? Math.max(0, typical - this.inStage) : typical;
    }
    const done = this.results.length;
    const avgSec = done ? Math.max(6, (this.results.reduce((s, r) => s + r.metrics.durationMs, 0) / done) / 1000 + 5) : 14;
    return { stageNumber, stageCount: active.length, itemsDone: done, itemsLeftEstimate: left, secondsLeftEstimate: Math.round(left * avgSec) };
  }

  report(): PlacementReport {
    return buildReport({ model: this.model, results: this.results, skipped: this.skipped, layout: this.layout, startedAt: this.startedAt, finishedAt: this.finishedAt ?? this.now() });
  }
}
