import type { Metrics } from '../core/types.ts';
import { generate, normText, type GenMode } from '../generator/generate.ts';
import { Targets } from '../generator/targets.ts';
import { QWERTY, type Layout } from '../input/layouts.ts';
import type { TypingSession } from '../input/session.ts';
import { POP_BASE_MS, type LearnerModel } from '../model/learner.ts';
import { mulberry32, pick, type Rng } from '../util/rand.ts';
import { thompsonSelect } from './bandit.ts';
import { DifficultyController } from './difficulty.ts';
import { computeGraph, explainNode, nextNode, nodeById } from './graph.ts';
import { LESSONS, lessonForItem, type LessonType } from './lessons.ts';

/* ---------------- preferences ---------------- */
export interface PlanPrefs { dailyMinutes: number; goal: { wpm: number; accuracy: number } | null; focus: string[] }
export const DEFAULT_PREFS: PlanPrefs = { dailyMinutes: 15, goal: null, focus: [] };
export const FOCUS_GROUPS: Record<string, { label: string; cats?: string[] }> = {
  fingers: { label: 'Single keys and fingers', cats: ['key'] },
  pairs: { label: 'Letter pairs', cats: ['bigram', 'trigram'] },
  words: { label: 'Words', cats: ['word'] },
  numbers: { label: 'Numbers', cats: ['number'] },
  symbols: { label: 'Capitals and symbols', cats: ['shift', 'punct'] },
  speed: { label: 'Speed' },
  accuracy: { label: 'Accuracy' },
  code: { label: 'Code' },
};
const focusCats = (focus: string[]): string[] | undefined => {
  const cats = focus.flatMap((f) => FOCUS_GROUPS[f]?.cats ?? []);
  return cats.length ? cats : undefined;
};

/* ---------------- plan structures ---------------- */
export type Phase = 'warmup' | 'weakness' | 'review' | 'new' | 'real' | 'cooldown';
export const PHASE_LABEL: Record<Phase | 'free', string> = { free: 'Free practice', warmup: 'Warm-up', weakness: 'Weak spots', review: 'Review', new: 'New material', real: 'Real text', cooldown: 'Cool-down' };
const PHASES: Phase[] = ['warmup', 'weakness', 'review', 'new', 'real', 'cooldown'];
const SHARE: Record<Phase, number> = { warmup: 0.1, weakness: 0.35, review: 0.15, new: 0.2, real: 0.15, cooldown: 0.05 };

export interface Exercise {
  id: string; phase: Phase | 'free'; lesson: LessonType; title: string; text: string; mode: GenMode;
  errorMode: 'continue' | 'stop'; backspace: 'allow' | 'block';
  why: string[]; targets: string[]; difficulty: number; estSeconds: number;
  flags: { speedLocked?: boolean; accuracyRelaxed?: boolean; blind?: boolean; noTimer?: boolean; metronome?: { bpm: number; everyKeys: 1 | 2 } };
  targetWpm?: number; node?: string;
}
export interface Outcome { accepted: boolean; reason?: string; metrics?: Metrics; change?: 'harder' | 'easier' | 'same'; advice?: string; level?: number; breakSuggested?: boolean }
export interface PlanPreviewBlock { phase: Phase; minutes: number; title: string; why: string[] }
export interface SessionSummary {
  minutes: number; exercises: number; avgNetWpm: number; avgAccuracy: number; level: number;
  baselineBefore: number; baselineAfter: number; nextUp: string | null; breakSuggested: boolean;
}
export interface RunnerOptions { layout?: Layout; rng?: Rng; now?: () => number; customText?: string; startLevel?: number; /** Texts shown recently (so they are not repeated). */ recent?: string[] }
const SENT_SPLIT = /(?<=[.!?])\s+/;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const label = (id: string) => { const n = id.slice(id.indexOf(':') + 1); return n === 'space' ? '␣' : n; };
const REVIEWABLE = new Set(['key', 'bigram', 'trigram', 'word', 'shift', 'punct', 'number', 'double']);

/** Minutes per phase; phases with nothing to do hand their time to the next one that can use it. */
export function phaseBudgets(dailyMinutes: number, hasReview: boolean, hasNew: boolean): Record<Phase, number> {
  const share = { ...SHARE };
  if (!hasReview) { share.weakness += share.review; share.review = 0; }
  if (!hasNew) { share.real += share.new; share.new = 0; }
  return Object.fromEntries(PHASES.map((p) => [p, share[p] * dailyMinutes])) as Record<Phase, number>;
}

/**
 * Builds a session exercise by exercise. After every completed exercise the model has learned from it, so the next
 * pick (weak spot, review, new material...) always reflects the latest data: the plan is continuously rewritten.
 */
export class SessionRunner {
  readonly controller: DifficultyController;
  readonly rng: Rng;
  private readonly layout: Layout;
  private readonly now: () => number;
  private readonly phases: { phase: Phase; orig: number; budgetMs: number; spentMs: number; done: number }[];
  private idx = 0;
  private elapsedMs = 0;
  private counter = 0;
  private current: Exercise | null = null;
  private recentPrimary: string[] = [];
  private outcomes: { exercise: Exercise; metrics: Metrics }[] = [];
  private readonly baselineBefore: number;
  private flip = false;
  private seen = new Set<string>();

  private readonly model: LearnerModel;
  private readonly prefs: PlanPrefs;
  private readonly opts: RunnerOptions;

  constructor(model: LearnerModel, prefs: PlanPrefs, opts: RunnerOptions = {}) {
    this.model = model; this.prefs = prefs; this.opts = opts;
    this.rng = opts.rng ?? Math.random;
    this.layout = opts.layout ?? QWERTY;
    this.now = opts.now ?? (() => Date.now());
    this.controller = new DifficultyController(opts.startLevel ?? 0.4);
    this.baselineBefore = model.baselineMs();
    for (const t of opts.recent ?? []) this.remember(t);
    const b = phaseBudgets(prefs.dailyMinutes, model.due(this.now()).length > 0, !!nextNode(computeGraph(model)));
    this.phases = PHASES.map((p) => ({ phase: p, orig: b[p] * 60000, budgetMs: b[p] * 60000, spentMs: 0, done: 0 }));
  }

  /** What today's session will contain, computed from the current model (nothing is committed). */
  planPreview(): PlanPreviewBlock[] {
    const m = this.model;
    const due = m.due(this.now());
    const infos = computeGraph(m);
    const node = nextNode(infos);
    const b = phaseBudgets(this.prefs.dailyMinutes, due.length > 0, !!node);
    const weak = m.weaknesses({ limit: 3, minN: 2 }).filter((w) => w.score > 0);
    const text: Record<Phase, { title: string; why: string[] }> = {
      warmup: { title: 'Warm up on keys you already do well', why: ['Gets your fingers moving before the hard stuff.'] },
      weakness: weak.length
        ? { title: `Weak spots: ${weak.map((w) => label(w.id)).join(', ')}`, why: [`Chosen by sampling your uncertainty, so confident weak spots come first and uncertain items still get explored.`, ...(m.explain(weak[0]!.id)?.lines.slice(0, 1) ?? [])] }
        : { title: 'Explore common letter pairs', why: ['Not enough data yet, so the first sessions explore common keys and pairs.'] },
      review: { title: `Review ${due.length} skill${due.length === 1 ? '' : 's'} before you forget them`, why: ['Spaced repetition: skills return just before they would fade.'] },
      new: node ? { title: node.node.name, why: explainNode(m, infos, node.node.id).slice(0, 2) } : { title: 'New material', why: [] },
      real: { title: 'Real sentences with your weak spots hidden inside', why: ['Real text makes the skills transfer.'] },
      cooldown: { title: 'Relaxed cool-down', why: ['Zero pressure; let your hands settle.'] },
    };
    return PHASES.filter((p) => b[p] > 0).map((p) => ({ phase: p, minutes: Math.round(b[p] * 10) / 10, ...text[p] }));
  }

  private remember(text: string): void {
    this.seen.add(normText(text));
    for (const sentence of text.split(SENT_SPLIT)) if (sentence.length > 15) this.seen.add(normText(sentence));
  }

  get elapsedMinutes(): number { return this.elapsedMs / 60000; }

  /** The next exercise, or null when the time budget is used up. Calling it again before completing returns the same exercise. */
  next(): Exercise | null {
    if (this.current) return this.current;
    while (this.idx < this.phases.length) {
      const ph = this.phases[this.idx]!;
      const remaining = ph.budgetMs - ph.spentMs;
      const capped = (ph.phase === 'warmup' || ph.phase === 'cooldown') && ph.done >= 2;
      if (remaining <= 0 || capped || (ph.done > 0 && remaining < 8000)) { this.advance(); continue; }
      const ex = this.build(ph.phase);
      if (!ex) { this.advance(); continue; }
      this.current = ex;
      return ex;
    }
    return null;
  }

  private advance(): void {
    const ph = this.phases[this.idx]!;
    const leftover = ph.budgetMs - ph.spentMs;      // negative when the phase overran
    this.idx++;
    const nx = this.phases[this.idx];
    if (nx) nx.budgetMs = Math.max(0.25 * nx.orig, nx.orig + leftover);
  }

  complete(session: TypingSession): Outcome {
    const ex = this.current;
    if (!ex) return { accepted: false, reason: 'There is no active exercise.' };
    if (session.blockedSynthetic > 0) return { accepted: false, reason: 'Automated input was detected. Please type the text yourself.' };
    if (!session.finished) return { accepted: false, reason: 'Finish the text first.' };
    const m = session.metrics();
    this.model.ingestSession(session, { scenario: LESSONS[ex.lesson].scenario, now: this.now() });
    const res = this.controller.update(m, { frustrated: DifficultyController.frustrated(session) });
    const ms = m.durationMs + 4000;
    const ph = this.phases[this.idx];
    if (ph && ex.phase !== 'free') { ph.spentMs += ms; ph.done++; }
    this.elapsedMs += ms;
    if (ex.targets[0]) this.recentPrimary.push(ex.targets[0]);
    this.outcomes.push({ exercise: ex, metrics: m });
    this.remember(ex.text);
    this.current = null;
    return { accepted: true, metrics: m, change: res.change, advice: res.advice, level: res.level, breakSuggested: this.controller.fatigueSuggested(this.elapsedMinutes) };
  }

  summary(): SessionSummary {
    const ms = this.outcomes.map((o) => o.metrics);
    const avg = (f: (m: Metrics) => number) => (ms.length ? ms.reduce((s, m) => s + f(m), 0) / ms.length : 0);
    return {
      minutes: this.elapsedMinutes, exercises: ms.length, avgNetWpm: avg((m) => m.netWpm), avgAccuracy: avg((m) => m.rawAccuracy), level: this.controller.level,
      baselineBefore: this.baselineBefore, baselineAfter: this.model.baselineMs(),
      nextUp: nextNode(computeGraph(this.model))?.node.name ?? null, breakSuggested: this.controller.fatigueSuggested(this.elapsedMinutes),
    };
  }

  /** Recent average speed/accuracy against the user's goal tells us whether to lean toward speed or accuracy work. */
  private goalBias(): 'speed' | 'accuracy' | null {
    const g = this.prefs.goal;
    const h = this.controller.history.slice(-4);
    if (!g || h.length < 2) return null;
    const acc = h.reduce((s, x) => s + x.acc, 0) / h.length;
    const wpm = h.reduce((s, x) => s + x.netWpm, 0) / h.length;
    if (acc < g.accuracy) return 'accuracy';
    return wpm < g.wpm ? 'speed' : null;
  }

  /* ---------------- building one exercise ---------------- */
  private build(phase: Phase): Exercise | null {
    const model = this.model;
    const base = model.baselineMs();
    const level = this.controller.level;
    const g = model.globalErrorRate();
    let lesson: LessonType;
    let targets: Targets;
    let why: string[] = [];
    let title = '';
    let primary: string | undefined;
    let node: string | undefined;
    let mode: GenMode | undefined;
    let bias = 0;

    switch (phase) {
      case 'warmup': {
        const strong = [...model.items.values()].filter((i) => i.cat === 'key' && i.n >= 3 && i.pL > 0.8).sort((a, b) => b.pL - a.pL).slice(0, 8).map((i) => i.id);
        targets = Targets.fromItems(strong.length >= 3 ? strong : 'fjdksla'.split('').map((c) => `key:${c}`));
        lesson = 'warmup'; title = 'Warm-up';
        why = ['Easy keys you already do well, to get your fingers moving.'];
        break;
      }
      case 'weakness': {
        const cats = focusCats(this.prefs.focus);
        const picks = thompsonSelect(model, { k: 3, rng: this.rng, cats: cats && this.rng() < 0.6 ? cats : undefined, exclude: new Set(this.recentPrimary.slice(-2)), minN: 2 });
        const patterns = model.patterns().filter((p) => p.id.startsWith('conf:') || p.id.startsWith('trans:'));
        if (patterns.length && this.rng() < 0.25) {
          const p = pick(patterns.slice(0, 3), this.rng);
          const [type, a, b] = p.id.split(/[:>]/);
          const ids = type === 'trans' && a ? [`bigram:${a}`, `bigram:${a[1]}${a[0]}`, `key:${a[0]}`, `key:${a[1]}`] : [`key:${a}`, `key:${b}`];
          targets = Targets.fromItems(ids); lesson = 'error-correction'; title = `Fix: ${p.name}`;
          why = [p.detail, 'If you slip, correct it right away and keep your rhythm.']; primary = ids[0];
          break;
        }
        if (!picks.length) { targets = Targets.exploration(model); lesson = 'wordlist'; title = 'Explore common keys and pairs'; why = ['Not enough data yet to rank weak spots, so this explores common keys and letter pairs.']; break; }
        const top = model.items.get(picks[0]!.id)!;
        const errorDominant = model.estimate(top).errMean > g * 1.5;
        lesson = lessonForItem(top.id, errorDominant);
        const gb = this.goalBias();
        if (['finger-position', 'wordlist'].includes(lesson)) {
          if (gb === 'accuracy' || this.prefs.focus.includes('accuracy')) lesson = 'accuracy';
          else if (gb === 'speed' || (this.prefs.focus.includes('speed') && this.rng() < 0.5)) lesson = this.rng() < 0.5 ? 'rhythm' : 'speed';
        }
        targets = new Targets();
        picks.forEach((p) => targets.add(p.id, p.sampledCost));
        targets.expandFingers(this.layout).normalize();
        primary = picks[0]!.id;
        title = `${LESSONS[lesson].name}: ${picks.map((p) => label(p.id)).join(', ')}`;
        why = [...(model.explain(primary)?.lines.slice(0, 2) ?? []), picks[0]!.exploring ? 'Picked by sampling: this item is uncertain, so it is worth exploring.' : 'Picked by sampling: this is a confident weak spot.'];
        break;
      }
      case 'review': {
        const due = model.due(this.now()).filter((d) => REVIEWABLE.has(d.id.slice(0, d.id.indexOf(':'))) && !this.recentPrimary.slice(-3).includes(d.id)).slice(0, 3);
        if (!due.length) return null;
        primary = due[0]!.id;
        lesson = lessonForItem(primary, false); bias = -0.15;
        targets = Targets.fromItems(due.map((d) => d.id));
        title = `Review: ${due.map((d) => label(d.id)).join(', ')}`;
        why = [`These skills are due: predicted recall has dropped to about ${(due[0]!.retrievability * 100).toFixed(0)}%. Reviewing them now keeps them from fading.`];
        break;
      }
      case 'new': {
        const infos = computeGraph(model);
        const n = nextNode(infos);
        if (!n) return null;
        node = n.node.id; lesson = n.node.lesson;
        targets = new Targets();
        for (const id of n.node.items) targets.add(id, 1 + 3 * (1 - (model.items.get(id)?.pL ?? 0.25)));
        targets.expandFingers(this.layout).normalize();
        primary = n.node.items[0];
        title = n.node.name;
        why = explainNode(model, infos, n.node.id).slice(0, 3);
        break;
      }
      case 'real': {
        targets = Targets.fromModel(model, { layout: this.layout });
        this.flip = !this.flip;
        lesson = this.flip || level < 0.45 ? 'sentences' : 'paragraph';
        if (this.prefs.focus.includes('code') && this.rng() < 0.5) lesson = 'code';
        else if (this.opts.customText && this.rng() < 0.4) mode = 'custom';
        title = mode === 'custom' ? 'Your own text' : LESSONS[lesson].name;
        why = ['Natural text dense in your current weak spots, so the skills transfer to real typing.'];
        break;
      }
      case 'cooldown': {
        targets = Targets.exploration(model); lesson = 'zen'; title = 'Cool-down';
        why = ['Relaxed typing with no pressure. Let your hands settle.'];
        break;
      }
    }

    return this.assemble(phase, lesson, title, targets, why, { mode, bias, node });
  }

  /** Generate the text and package everything an exercise needs. */
  private assemble(phase: Phase | 'free', lesson: LessonType, title: string, targets: Targets, why: string[], o: { mode?: GenMode; bias?: number; node?: string }): Exercise {
    const base = this.model.baselineMs();
    const level = this.controller.level;
    const def = LESSONS[lesson];
    const difficulty = clamp(level + def.difficultyBias + (o.bias ?? 0), 0.05, 0.95);
    const length = def.type === 'burst' ? def.length : Math.round(def.length * (0.8 + 0.4 * level));
    const gen = generate({ mode: o.mode ?? def.mode, targets, rng: this.rng, length, difficulty, customText: this.opts.customText, layout: this.layout, avoid: this.seen });
    const cps = 1000 / (base || POP_BASE_MS);
    const kpm = 60000 / (base * 1.15);
    const metronome = def.metronome ? (kpm > 240 ? { bpm: Math.round(kpm / 2), everyKeys: 2 as const } : { bpm: Math.round(kpm), everyKeys: 1 as const }) : undefined;
    return {
      id: `ex${this.counter++}`, phase, lesson, title, text: gen.text, mode: gen.mode,
      errorMode: def.errorMode, backspace: def.backspace, why: [...why, gen.note], targets: targets.top(5).map(([id]) => id), difficulty, node: o.node,
      estSeconds: Math.round((gen.text.length / cps) * 1.15 + 6),
      flags: { speedLocked: def.speedLocked, accuracyRelaxed: def.accuracyRelaxed, blind: def.blind, noTimer: def.noTimer, metronome },
      targetWpm: def.type === 'speed' ? Math.round((12000 / base) * (1.05 + 0.3 * level)) : undefined,
    };
  }

  /** Free practice: the user picked a lesson type (and optionally a skill-graph node). Adapts like any other exercise. */
  free(lesson: LessonType, nodeId?: string): Exercise {
    const node = nodeId ? nodeById(nodeId) : undefined;
    let targets: Targets;
    let title: string;
    let why: string[];
    if (node && node.items.length) {
      targets = new Targets();
      for (const id of node.items) targets.add(id, 1 + 3 * (1 - (this.model.items.get(id)?.pL ?? 0.25)));
      targets.expandFingers(this.layout).normalize();
      title = `${node.name}: ${LESSONS[lesson].name.toLowerCase()}`;
      why = [`You chose to practise “${node.name}”. Text is aimed at its weakest skills.`];
    } else {
      targets = Targets.fromModel(this.model, { layout: this.layout });
      title = LESSONS[lesson].name;
      why = ['You chose this lesson. The text is aimed at your current weak spots.'];
    }
    this.current = this.assemble('free', lesson, title, targets, why, { node: node?.id });
    return this.current;
  }

  /** Drop the current exercise without counting it (no learning, no time). */
  skip(): void { this.current = null; }
}
export { mulberry32 };
