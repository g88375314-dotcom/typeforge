import { BIGRAMS } from '../data/ngrams.ts';
import { frequency } from '../model/freq.ts';
import type { LearnerModel } from '../model/learner.ts';
import { QWERTY, type Layout } from '../input/layouts.ts';

/** What a generated text should be dense in: skill-item ids with importance weights summing to 1. */
export class Targets {
  readonly weights = new Map<string, number>();

  add(id: string, w: number): this {
    if (w > 0) this.weights.set(id, (this.weights.get(id) ?? 0) + w);
    return this;
  }
  get size(): number { return this.weights.size; }
  normalize(): this {
    let t = 0;
    for (const w of this.weights.values()) t += w;
    if (t > 0) for (const [k, w] of this.weights) this.weights.set(k, w / t);
    return this;
  }
  top(n: number): [string, number][] { return [...this.weights].sort((a, b) => b[1] - a[1]).slice(0, n); }

  static fromItems(ids: string[], layout: Layout = QWERTY): Targets {
    const t = new Targets();
    ids.forEach((id, i) => t.add(id, 1 / (1 + i * 0.15)));
    return t.expandFingers(layout).normalize();
  }

  /** Weak items first; pattern items (slow finger, confusions, transpositions) are expanded to the keys/pairs they involve. */
  static fromModel(model: LearnerModel, opts: { cats?: string[]; limit?: number; layout?: Layout } = {}): Targets {
    const t = new Targets();
    const weak = model.weaknesses({ limit: opts.limit ?? 40, cats: opts.cats, minN: 3 }).filter((w) => w.score > 0);
    for (const w of weak) t.add(w.id, w.score);
    for (const p of model.patterns().slice(0, 6)) {
      const [type, a, b] = p.id.split(/[:>]/);
      const w = Math.max(1, p.score) * 20;
      if (type === 'conf') { t.add(`key:${a}`, w); t.add(`key:${b}`, w); }
      else if (type === 'trans' && a) { t.add(`bigram:${a}`, w * 2); t.add(`bigram:${a[1]}${a[0]}`, w); }
      else if (type === 'slow' || type === 'finger' || type === 'fr') t.add(`finger:${a}`, w);
    }
    if (!t.size) return Targets.exploration(model);
    return t.expandFingers(opts.layout ?? QWERTY).normalize();
  }

  /** Nothing is clearly weak yet: aim at the common items the model knows least about. */
  static exploration(model: LearnerModel): Targets {
    const t = new Targets();
    for (const [id] of Object.entries(BIGRAMS).filter(([k]) => !k.includes('^') && !k.includes('$')).sort((a, b) => b[1] - a[1]).slice(0, 30)) {
      const have = model.items.get(`bigram:${id}`)?.n ?? 0;
      t.add(`bigram:${id}`, frequency(`bigram:${id}`) / (1 + have));
    }
    for (const ch of 'etaoinshrdlcumwfgypbvk') t.add(`key:${ch}`, frequency(`key:${ch}`) / (1 + (model.items.get(`key:${ch}`)?.n ?? 0)));
    return t.normalize();
  }

  /** `finger:X` targets become the letter keys that finger owns. */
  expandFingers(layout: Layout): this {
    for (const [id, w] of [...this.weights]) {
      if (!id.startsWith('finger:')) continue;
      this.weights.delete(id);
      const f = id.slice(7);
      const keys = layout.keys.filter((k) => k.finger === f && /[a-z]/.test(k.base));
      keys.forEach((k) => this.add(`key:${k.base}`, w / Math.max(1, keys.length)));
    }
    return this;
  }
}
