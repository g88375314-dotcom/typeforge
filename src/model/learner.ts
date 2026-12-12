import type { TypingSession } from '../input/session.ts';
import { keyForChar, QWERTY } from '../input/layouts.ts';
import { bktUpdate, BKT_DEFAULT, isMastered } from './bkt.ts';
import { fitPowerLaw, isPlateau, predict, xToReach, type PowerFit } from './curve.ts';
import { frequency, isTrainable } from './freq.ts';
import { extractObservations, ROW_NAMES, type Obs } from './items.ts';
import { initSrs, retrievability, reviewSrs, type Grade, type SrsState } from './srs.ts';
import { betaMean, clamp, credibleInterval, ewma, median, madSigma, pushCapped, slope } from './stats.ts';

/* ---------------- parameters (all tunable; documented in docs/learning-engine.md in Stage 8) ---------------- */
export const POP_BASE_MS = 260;                       // population median inter-key time
export const ERROR_COST_MS = 600;                     // time lost per error (notice + backspace + retype)
const PRIOR_ERR: Record<string, number> = { key: 0.03, bigram: 0.04, trigram: 0.05, word: 0.06, shift: 0.07, punct: 0.07, number: 0.07, double: 0.04, finger: 0.03, hand: 0.03, scenario: 0.04 };
const FINGER_MS: Record<string, number> = { L5: 1.18, L4: 1.1, L3: 1.0, L2: 0.93, R2: 0.93, R3: 1.0, R4: 1.1, R5: 1.18, TH: 0.9 };
const PRIOR_ERR_STRENGTH = 20;                        // pseudo-observations behind the population prior
const PRIOR_MS_STRENGTH = 8;
const EVIDENCE_DECAY = 0.997;                         // per-observation forgetting of old Beta evidence
const EWMA_ALPHA = 0.15;
const SAMPLE_CAP = 60;
const POINT_CAP = 100;
const REVIEWABLE = new Set(['key', 'bigram', 'trigram', 'word', 'shift', 'punct', 'number', 'double']);

export interface ItemStat {
  id: string; cat: string;
  n: number; errs: number;
  a: number; b: number; a0: number; b0: number;       // Beta posterior and its prior
  priorMs: number; msN: number;
  ewmaMs: number | null; ewmaErr: number;
  samples: number[];                                  // recent correct-key timings (ms)
  points: { s: number; ms: number }[];                // per-session median timing -> learning curve
  pL: number;                                         // BKT P(mastered)
  srs: SrsState | null;
  firstT: number; lastT: number;
}
export interface TagStat { n: number; errs: number }

export interface Estimate { ms: number; msSpread: number; errMean: number; errCI: [number, number]; slopeMsPerSample: number }
export interface Weakness { id: string; score: number; cost: number; freq: number; est: Estimate; item: ItemStat }
export interface Pattern { id: string; name: string; detail: string; score: number; errs: number; n: number }
export interface IngestSummary { keystrokes: number; errors: number; itemsTouched: number }

const catOf = (id: string) => id.slice(0, id.indexOf(':'));
const nameOf = (id: string) => id.slice(id.indexOf(':') + 1);
const FINGER_NAME: Record<string, string> = { L5: 'left pinky', L4: 'left ring finger', L3: 'left middle finger', L2: 'left index finger', R2: 'right index finger', R3: 'right middle finger', R4: 'right ring finger', R5: 'right pinky', TH: 'thumb' };
const KIND_NAME: Record<string, string> = { 'adjacent-slip': 'hitting a neighbouring key', 'same-finger': 'same-finger confusion', 'wrong-hand': 'reaching with the wrong hand', 'double-letter': 'double-letter slips', 'shift-case': 'Shift/capitalization mistakes', 'punct-number': 'punctuation and number-row slips', 'layout-confusion': 'layout confusion', substitution: 'other wrong keys' };

function priorFor(id: string): { err: number; ms: number } {
  const cat = catOf(id), name = nameOf(id);
  let mult = 1;
  if (cat === 'key') mult = FINGER_MS[keyForChar(QWERTY, name === 'space' ? ' ' : name)?.key.finger ?? 'L3'] ?? 1;
  else if (cat === 'finger') mult = FINGER_MS[name] ?? 1;
  return { err: PRIOR_ERR[cat] ?? 0.04, ms: POP_BASE_MS * mult };
}

export class LearnerModel {
  items = new Map<string, ItemStat>();
  tags = new Map<string, TagStat>();
  sessions = 0;
  keystrokes = 0;
  errors = 0;
  createdAt: number;

  constructor(createdAt = Date.now()) { this.createdAt = createdAt; }

  /* ------------------------------ updating ------------------------------ */

  ingestSession(session: TypingSession, ctx: { scenario?: string; now?: number } = {}): IngestSummary {
    const now = ctx.now ?? Date.now();
    const ex = extractObservations(session, ctx.scenario ?? 'prose');
    const base = this.baselineMs();
    const sessionIdx = this.sessions + 1;
    const perItem = new Map<string, { n: number; errs: number; ms: number[] }>();

    for (const o of ex.obs) {
      const it = this.ensure(o.id, now);
      this.applyObs(it, o, base, now);
      const g = perItem.get(o.id) ?? { n: 0, errs: 0, ms: [] };
      g.n++; if (o.err) g.errs++; if (o.ms !== null) g.ms.push(o.ms);
      perItem.set(o.id, g);
    }
    for (const [id, g] of perItem) {
      const it = this.items.get(id)!;
      if (g.ms.length) pushCapped(it.points, { s: sessionIdx, ms: median(g.ms) }, POINT_CAP);
      if (REVIEWABLE.has(it.cat) && g.n >= 3) {
        const expected = base * (it.priorMs / POP_BASE_MS);
        const grade = this.gradeFor(g.errs / g.n, g.ms.length ? median(g.ms) : null, expected);
        it.srs = it.srs ? reviewSrs(it.srs, grade, now) : initSrs(grade, now);
      }
    }
    for (const t of ex.tags) {
      const st = this.tags.get(t.tag) ?? { n: 0, errs: 0 };
      st.n++; if (t.err) st.errs++;
      this.tags.set(t.tag, st);
    }
    this.sessions++;
    this.keystrokes += ex.keystrokes;
    this.errors += ex.errors;
    return { keystrokes: ex.keystrokes, errors: ex.errors, itemsTouched: perItem.size };
  }

  private gradeFor(errRate: number, medMs: number | null, expectedMs: number): Grade {
    if (errRate > 0.25) return 1;
    if (errRate > 0.1 || (medMs !== null && medMs > expectedMs * 1.5)) return 2;
    if (errRate === 0 && medMs !== null && medMs < expectedMs * 0.9) return 4;
    return 3;
  }

  private ensure(id: string, now: number): ItemStat {
    let it = this.items.get(id);
    if (!it) {
      const p = priorFor(id);
      it = {
        id, cat: catOf(id), n: 0, errs: 0,
        a: p.err * PRIOR_ERR_STRENGTH, b: (1 - p.err) * PRIOR_ERR_STRENGTH, a0: p.err * PRIOR_ERR_STRENGTH, b0: (1 - p.err) * PRIOR_ERR_STRENGTH,
        priorMs: p.ms, msN: 0, ewmaMs: null, ewmaErr: p.err, samples: [], points: [],
        pL: BKT_DEFAULT.pInit, srs: null, firstT: now, lastT: now,
      };
      this.items.set(id, it);
    }
    return it;
  }

  private applyObs(it: ItemStat, o: Obs, baseMs: number, now: number): void {
    it.n++; if (o.err) it.errs++;
    it.a = it.a0 + EVIDENCE_DECAY * (it.a - it.a0) + (o.err ? 1 : 0);
    it.b = it.b0 + EVIDENCE_DECAY * (it.b - it.b0) + (o.err ? 0 : 1);
    it.ewmaErr = ewma(it.ewmaErr, o.err ? 1 : 0, 0.1);
    let fast = true;
    if (o.ms !== null) {
      const cap = it.samples.length >= 8 ? median(it.samples) * 4 : Infinity;   // winsorize wild outliers
      const ms = Math.min(o.ms, cap);
      pushCapped(it.samples, ms, SAMPLE_CAP);
      it.ewmaMs = ewma(it.ewmaMs, ms, EWMA_ALPHA);
      it.msN++;
      fast = ms <= baseMs * (it.priorMs / POP_BASE_MS) * 1.6;
    }
    it.pL = bktUpdate(it.pL, !o.err && fast);
    it.lastT = now;
  }

  /* ------------------------------ reading ------------------------------ */

  estimate(it: ItemStat): Estimate {
    const med = it.samples.length ? 0.5 * median(it.samples) + 0.5 * (it.ewmaMs ?? median(it.samples)) : it.priorMs;
    const ms = (it.msN * med + PRIOR_MS_STRENGTH * it.priorMs) / (it.msN + PRIOR_MS_STRENGTH);
    return {
      ms, msSpread: madSigma(it.samples), errMean: betaMean(it.a, it.b), errCI: credibleInterval(it.a, it.b, 0.9),
      slopeMsPerSample: slope(it.samples),
    };
  }

  /** The user's own typical speed, normalised for finger difficulty: median over keys with enough data. */
  baselineMs(): number {
    const v: number[] = [];
    for (const it of this.items.values()) {
      if (it.cat === 'key' && it.msN >= 3) v.push(this.estimate(it).ms / (it.priorMs / POP_BASE_MS));
    }
    return v.length >= 4 ? median(v) : POP_BASE_MS;
  }

  globalErrorRate(): number { return this.keystrokes ? Math.max(0.02, this.errors / this.keystrokes) : 0.04; }

  /** Weakness = frequency x expected cost (time lost + excess errors x fix cost). Fixes what hurts most, not what is rare. */
  weaknesses(opts: { limit?: number; cats?: string[]; minN?: number } = {}): Weakness[] {
    const base = this.baselineMs();
    const g = this.globalErrorRate();
    const out: Weakness[] = [];
    for (const it of this.items.values()) {
      if (!isTrainable(it.id) || it.n < (opts.minN ?? 3)) continue;
      if (opts.cats && !opts.cats.includes(it.cat)) continue;
      const est = this.estimate(it);
      const slowness = Math.max(0, est.ms - base * (it.priorMs / POP_BASE_MS));
      const excess = Math.max(0, est.errMean - g);
      const cost = slowness + excess * ERROR_COST_MS;
      const freq = frequency(it.id);
      out.push({ id: it.id, score: freq * cost, cost, freq, est, item: it });
    }
    out.sort((x, y) => y.score - x.score);
    return out.slice(0, opts.limit ?? 10);
  }

  mastery(id: string): { p: number; mastered: boolean } | null {
    const it = this.items.get(id);
    return it ? { p: it.pL, mastered: isMastered(it.pL) } : null;
  }

  /** Items whose predicted recall has dropped to the target retention (oldest due first). */
  due(now = Date.now()): { id: string; retrievability: number; dueAt: number }[] {
    const out: { id: string; retrievability: number; dueAt: number }[] = [];
    for (const it of this.items.values()) {
      if (!it.srs || it.srs.due > now) continue;
      out.push({ id: it.id, retrievability: retrievability((now - it.srs.last) / 86_400_000, it.srs.s), dueAt: it.srs.due });
    }
    return out.sort((x, y) => x.dueAt - y.dueAt);
  }

  /** Power-law learning curve for one item, forecast and plateau flag. */
  curve(id: string, targetMs?: number): { fit: PowerFit; nextMs: number; sessionsToTarget: number | null; plateau: boolean } | null {
    const it = this.items.get(id);
    if (!it) return null;
    const fit = fitPowerLaw(it.points.map((p, i) => ({ x: i + 1, y: p.ms })));
    if (!fit) return null;
    const nth = it.points.length;
    const reach = targetMs ? xToReach(fit, targetMs) : null;
    return { fit, nextMs: predict(fit, nth + 1), sessionsToTarget: reach === null ? null : Math.max(0, Math.ceil(reach - nth)), plateau: isPlateau(it.points.map((p) => p.ms)) };
  }

  /** Error patterns named in plain language, found by comparing tag error rates to the user's own average. */
  patterns(): Pattern[] {
    const g = this.globalErrorRate();
    const out: Pattern[] = [];
    const totalErrs = this.errors || 1;
    for (const [tag, st] of this.tags) {
      const [type, p1, p2] = tag.split(/[:>]/);
      if (type === 'fr' || type === 'finger') {
        if (st.n < 15 || st.errs < 3) continue;
        const lo = credibleInterval(st.errs + 1, st.n - st.errs + 1, 0.9)[0];
        if (lo <= g * 1.3) continue;
        const where = type === 'fr' ? ` on the ${ROW_NAMES[Number(p2)]} row` : '';
        out.push({ id: tag, name: `${cap(FINGER_NAME[p1!] ?? p1!)}${where}`, detail: `${st.errs} errors in ${st.n} keystrokes (${pct(st.errs / st.n)}) vs your average ${pct(g)}`, score: (st.errs / st.n) / g, errs: st.errs, n: st.n });
      } else if (type === 'conf' && st.errs >= 3) {
        out.push({ id: tag, name: `You type '${disp(p2!)}' when '${disp(p1!)}' is expected`, detail: `${st.errs} times`, score: st.errs / 2, errs: st.errs, n: st.errs });
      } else if (type === 'trans' && st.errs >= 2) {
        out.push({ id: tag, name: `'${p1}' → '${p1![1]}${p1![0]}' transpositions`, detail: `${st.errs} times left in the final text`, score: st.errs, errs: st.errs, n: st.errs });
      } else if (type === 'kind' && p1 !== 'ok' && st.errs >= 5 && st.errs / totalErrs >= 0.4) {
        out.push({ id: tag, name: `Most mistakes are ${KIND_NAME[p1!] ?? p1}`, detail: `${pct(st.errs / totalErrs)} of all errors`, score: st.errs / totalErrs * 5, errs: st.errs, n: this.errors });
      }
    }
    // Speed patterns: a finger that is clearly slower than it should be for this user.
    const base = this.baselineMs();
    for (const it of this.items.values()) {
      if (it.cat !== 'finger' || it.msN < 20) continue;
      const est = this.estimate(it);
      const expected = base * (it.priorMs / POP_BASE_MS);
      if (est.ms > expected * 1.25) {
        const name = nameOf(it.id);
        out.push({ id: `slow:${name}`, name: `${cap(FINGER_NAME[name] ?? name)} is slow`, detail: `${Math.round(est.ms)} ms per key vs ${Math.round(expected)} ms expected for you (+${Math.round((est.ms / expected - 1) * 100)}%)`, score: est.ms / expected * 2, errs: it.errs, n: it.n });
      }
    }
    return out.sort((x, y) => y.score - x.score);
  }

  /** "Why this lesson?" — every recommendation can show the data behind it. */
  explain(id: string): { title: string; lines: string[] } | null {
    const it = this.items.get(id);
    if (!it) return null;
    const est = this.estimate(it);
    const base = this.baselineMs() * (it.priorMs / POP_BASE_MS);
    const freq = frequency(id);
    const [lo, hi] = est.errCI;
    const lines = [
      `${it.errs} errors in ${it.n} attempts (${pct(est.errMean)}; 90% range ${pct(lo)}–${pct(hi)}), your average is ${pct(this.globalErrorRate())}.`,
      it.msN ? `Typical time ${Math.round(est.ms)} ms vs ${Math.round(base)} ms expected for you${est.slopeMsPerSample < -0.5 ? ' (getting faster)' : est.slopeMsPerSample > 0.5 ? ' (getting slower)' : ''}.` : 'Not enough clean timings yet.',
      freq ? `Appears about ${freq.toFixed(freq < 10 ? 1 : 0)} times per 1000 characters of English.` : 'Diagnostic item (not trained directly).',
      `Mastery probability ${pct(it.pL)}.`,
    ];
    const titleCat: Record<string, string> = { key: 'Key', bigram: 'Pair', trigram: 'Triple', word: 'Word', shift: 'Shift', punct: 'Punctuation', number: 'Number', double: 'Double letter', finger: 'Finger', hand: 'Hand', scenario: 'Text type' };
    return { title: `${titleCat[it.cat] ?? it.cat} “${disp(nameOf(id))}”`, lines };
  }

  /* ------------------------------ persistence ------------------------------ */

  toJSON() {
    return { version: 1 as const, createdAt: this.createdAt, sessions: this.sessions, keystrokes: this.keystrokes, errors: this.errors, items: Object.fromEntries(this.items), tags: Object.fromEntries(this.tags) };
  }

  static fromJSON(raw: unknown): LearnerModel {
    const j = raw as ReturnType<LearnerModel['toJSON']>;
    if (!j || j.version !== 1 || typeof j.items !== 'object' || typeof j.tags !== 'object') throw new Error('Not a TypeForge learner model (version 1).');
    const m = new LearnerModel(Number(j.createdAt) || Date.now());
    m.sessions = Number(j.sessions) || 0; m.keystrokes = Number(j.keystrokes) || 0; m.errors = Number(j.errors) || 0;
    for (const [k, v] of Object.entries(j.items)) {
      if (!v || typeof v.n !== 'number' || !Array.isArray(v.samples)) throw new Error(`Corrupt item ${k}`);
      m.items.set(k, v);
    }
    for (const [k, v] of Object.entries(j.tags)) m.tags.set(k, v);
    return m;
  }
}

const pct = (v: number) => `${(clamp(v, 0, 1) * 100).toFixed(v < 0.1 ? 1 : 0)}%`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const disp = (s: string) => (s === 'space' ? '␣' : s);
