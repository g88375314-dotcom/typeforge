import { ADJ, ADV, CODE, CODE_LANGS, NOUNS, PREP, QUOTES, SENTENCES, TEMPLATES, VERBS_I, VERBS_T, type CodeLang } from '../data/corpus.ts';
import { BIGRAMS, TRIGRAMS } from '../data/ngrams.ts';
import { WORDS } from '../data/words.ts';
import type { Language } from '../data/languages.ts';
import { QWERTY, type Layout } from '../input/layouts.ts';
import { coverageOf } from '../placement/coverage.ts';
import { pick, pickWeighted, shuffle, type Rng } from '../util/rand.ts';
import { scoreText, type TextScore } from './score.ts';
import type { Targets } from './targets.ts';

export type GenMode = 'words' | 'pseudo' | 'sentences' | 'paragraph' | 'quote' | 'numbers' | 'symbols' | 'code' | 'custom' | 'keys';
export interface GenSpec {
  mode: GenMode; targets: Targets; rng: Rng;
  length: number;                // target characters
  difficulty: number;            // 0..1
  customText?: string; codeLang?: CodeLang; layout?: Layout; candidates?: number;
  /** Normalised sentences/quotes shown recently; the generator picks something else while it can. */
  avoid?: ReadonlySet<string>;
  /** Non-English practice (words, sentences, paragraph, quote use this language's lists). */
  lang?: Language;
}
export const normText = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const fresh = (items: readonly string[], avoid?: ReadonlySet<string>) => { const f = avoid ? items.filter((x) => !avoid.has(normText(x))) : items; return f.length ? f : items; };
export interface Generated { text: string; mode: GenMode; score: TextScore; note: string }

const MIN_NATURAL: Partial<Record<GenMode, number>> = { words: 0.78, pseudo: 0.5, sentences: 0.85, paragraph: 0.85, quote: 0.8, custom: 0 };
const SKIP_NATURAL = new Set<GenMode>(['numbers', 'symbols', 'code', 'keys', 'custom']);

/* ---------------- shared word helpers ---------------- */
const WORD_COV = new Map<string, Map<string, number>>();
const covOfWord = (w: string, layout: Layout = QWERTY) => { const key = `${layout.id}|${w}`; let c = WORD_COV.get(key); if (!c) { c = coverageOf(w, layout); WORD_COV.set(key, c); } return c; };
/** Target value of one word (sum of target weight x occurrences). */
export function wordValue(w: string, t: Targets, layout: Layout = QWERTY): number {
  let v = 0;
  for (const [id, c] of covOfWord(w, layout)) v += (t.weights.get(id) ?? 0) * c;
  return v;
}
const boost = (w: string, t: Targets, layout: Layout = QWERTY) => 1 + (60 * wordValue(w, t, layout)) / Math.max(1, w.length);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/* ---------------- builders ---------------- */
function buildWords(spec: GenSpec): string {
  const layout = spec.layout ?? QWERTY;
  const source = spec.lang && spec.lang.id !== 'en' ? spec.lang.words : WORDS;
  const n = Math.min(source.length, Math.max(20, Math.round(150 + spec.difficulty * 1000)));
  const pool = source.slice(0, n);
  const weights = pool.map((w, i) => boost(w, spec.targets, layout) / (i + 25) ** 0.45);
  const out: string[] = [];
  let len = 0;
  const used = new Set<string>();
  while (len < spec.length && out.length < Math.max(60, spec.length / 3)) {
    const w = pickWeighted(pool, weights, spec.rng);
    if (used.has(w) && used.size < pool.length / 2) continue;
    used.add(w); out.push(w); len += w.length + 1;
  }
  return out.join(' ');
}

const TRI_NEXT = new Map<string, [string, number][]>();
for (const [k, v] of Object.entries(TRIGRAMS)) { const p = k.slice(0, 2); (TRI_NEXT.get(p) ?? TRI_NEXT.set(p, []).get(p)!).push([k[2]!, v]); }
const BI_NEXT = new Map<string, [string, number][]>();
for (const [k, v] of Object.entries(BIGRAMS)) (BI_NEXT.get(k[0]!) ?? BI_NEXT.set(k[0]!, []).get(k[0]!)!).push([k[1]!, v]);

function pseudoWord(t: Targets, rng: Rng): string {
  for (let attempt = 0; attempt < 8; attempt++) {
    let ctx = '^^', out = '';
    const maxLen = 5 + Math.floor(rng() * 4);
    for (;;) {
      const opts = TRI_NEXT.get(ctx) ?? BI_NEXT.get(ctx[1]!) ?? [];
      if (!opts.length) break;
      const weights = opts.map(([c, w]) => {
        if (c === '$') return out.length < 3 ? 0 : out.length >= maxLen ? w * 1000 : w;
        const tw = (t.weights.get(`key:${c}`) ?? 0) + 2 * (t.weights.get(`bigram:${ctx[1]}${c}`) ?? 0) + (ctx[0] !== '^' ? 3 * (t.weights.get(`trigram:${ctx}${c}`) ?? 0) : 0);
        return w * (1 + 18 * tw);
      });
      const c = pickWeighted(opts.map((o) => o[0]), weights, rng);
      if (c === '$') break;
      out += c; ctx = ctx[1]! + c;
      if (out.length >= 10) break;
    }
    if (out.length >= 3 && /[aeiouy]/.test(out)) return out;
  }
  return 'tane';
}
function buildPseudo(spec: GenSpec): string {
  const out: string[] = [];
  let len = 0;
  while (len < spec.length) { const w = pseudoWord(spec.targets, spec.rng); out.push(w); len += w.length + 1; }
  return out.join(' ');
}

function fillTemplate(tpl: string, t: Targets, rng: Rng): string {
  const lists: Record<string, readonly string[]> = { adj: ADJ, noun: NOUNS, vt: VERBS_T, vi: VERBS_I, adv: ADV, prep: PREP };
  const s = tpl.replace(/\{(Adv|adj|noun|vt|vi|adv|prep)\}/g, (_m, name: string) => {
    const list = lists[name.toLowerCase()]!;
    const cands = Array.from({ length: 6 }, () => pick(list, rng));
    const w = pickWeighted(cands, cands.map((c) => boost(c, t)), rng);
    return name === 'Adv' ? cap(w) : w;
  });
  return cap(s);
}
function sentenceOnce(spec: GenSpec): string {
  if (spec.lang && spec.lang.id !== 'en') return pick(fresh(spec.lang.sentences, spec.avoid), spec.rng);
  const useTemplate = spec.rng() < 0.45;
  if (useTemplate) {
    let t = fillTemplate(pick(TEMPLATES, spec.rng), spec.targets, spec.rng);
    for (let i = 0; i < 6 && spec.avoid?.has(normText(t)); i++) t = fillTemplate(pick(TEMPLATES, spec.rng), spec.targets, spec.rng);
    return t;
  }
  const cands = SENTENCES.filter((s) => s.length <= Math.max(60, spec.length * 1.5));
  return pick(fresh(cands.length ? cands : SENTENCES, spec.avoid), spec.rng);
}
function buildSentences(spec: GenSpec): string {
  const out: string[] = [];
  let len = 0;
  while (len < spec.length * 0.7 && out.length < 4) { const s = sentenceOnce(spec); out.push(s); len += s.length + 1; }
  return out.join(' ');
}
function buildParagraph(spec: GenSpec): string {
  const n = 3 + Math.floor(spec.rng() * 2);
  return Array.from({ length: n }, () => sentenceOnce(spec)).join(' ');
}
const buildQuote = (spec: GenSpec): string => pick(fresh(spec.lang && spec.lang.id !== 'en' ? spec.lang.sentences : QUOTES, spec.avoid), spec.rng);

function buildNumbers(spec: GenSpec): string {
  const w = '0123456789'.split('').map((d) => 1 + 40 * ((spec.targets.weights.get(`number:${d}`) ?? 0) + (spec.targets.weights.get(`key:${d}`) ?? 0)));
  const dg = () => pickWeighted('0123456789'.split(''), w, spec.rng);
  const run = (n: number) => Array.from({ length: n }, dg).join('');
  const gens: (() => string)[] = [
    () => run(3 + Math.floor(spec.rng() * 4)), () => `${run(4)}-${run(2)}-${run(2)}`, () => `(${run(3)}) ${run(3)}-${run(4)}`,
    () => `$${run(2)}.${run(2)}`, () => `${run(2)}%`, () => `${run(2)}:${run(2)}`, () => `${dg()} + ${dg()} = ${run(2)}`, () => `${dg()} * ${dg()} = ${run(2)}`, () => `#${run(3)}`, () => `${run(2)}/${run(2)}`,
  ];
  const out: string[] = [];
  let len = 0;
  while (len < spec.length) { const s = pick(gens, spec.rng)(); out.push(s); len += s.length + 1; }
  return out.join(' ');
}

const SYMBOL_BLOCKS = ['user@mail.com', '(a + b) * c', '{x: 1, y: 2}', '50% off!', 'a_b-c', '#tag @user', '$9.99', '"quoted"', "it's", 'x = [1, 2]', 'a/b\\c', '5 < 6 > 3', 'q&a', '~/path', 'x^2', 'foo|bar', 'a;b:c', "don't", 'who? me!', 'a=b+c', '*note*', '(yes)', '[ok]', '<tag>', 'one-two', 'x * y / z', '100%', '#1 & #2', '"hi", "bye"', 'a != b', 'c:\\temp', '@home', '$$$', '!!!', '...'];
function buildSymbols(spec: GenSpec): string {
  const weights = SYMBOL_BLOCKS.map((b) => { let v = 0; for (const [id, c] of coverageOf(b)) v += (spec.targets.weights.get(id) ?? 0) * c; return 1 + 80 * v / b.length; });
  const out: string[] = [];
  let len = 0;
  while (len < spec.length) { const s = pickWeighted(SYMBOL_BLOCKS, weights, spec.rng); out.push(s); len += s.length + 1; }
  return out.join(' ');
}

function buildCode(spec: GenSpec): string {
  const lang = spec.codeLang ?? pick(CODE_LANGS, spec.rng);
  let tpl = pick(CODE[lang], spec.rng).replace(/\{\{/g, '\u0001').replace(/\}\}/g, '\u0002');
  const pool = WORDS.slice(0, 500).filter((w) => w.length >= 3);
  const chosen = new Map<string, string>();
  tpl = tpl.replace(/\{(w2|w3|w|W|n)\}/g, (_m, name: string) => {
    if (name === 'n') return String(1 + Math.floor(spec.rng() * 9));
    const key = name === 'W' ? 'w' : name;
    let v = chosen.get(key);
    if (!v) { const cands = Array.from({ length: 6 }, () => pick(pool, spec.rng)); v = pickWeighted(cands, cands.map((c) => boost(c, spec.targets)), spec.rng); chosen.set(key, v); }
    return name === 'W' ? cap(v) : v;
  });
  return tpl.replace(/\u0001/g, '{').replace(/\u0002/g, '}');
}

function buildCustom(spec: GenSpec): string {
  const src = (spec.customText ?? '').replace(/\s+/g, ' ').trim();
  if (!src) return '';
  const sentences = src.split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if (cur && (cur + ' ' + s).length > spec.length * 1.4) { chunks.push(cur); cur = s; } else cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) chunks.push(cur);
  const long = chunks.flatMap((c) => (c.length > spec.length * 2 ? (c.match(new RegExp(`.{1,${Math.round(spec.length * 1.3)}}(\\s|$)`, 'g')) ?? [c]).map((x) => x.trim()) : [c]));
  const usable = long.filter((c) => c.length >= 8);
  return pick(fresh(usable.length ? usable : long, spec.avoid), spec.rng);
}

function buildKeys(spec: GenSpec): string {
  let keys = spec.targets.top(12).map(([id]) => id).filter((id) => /^key:[a-z;,./']$/.test(id)).map((id) => id.slice(4)).slice(0, 4);
  if (keys.length < 2) keys = [...keys, 'f', 'j'].slice(0, Math.max(2, keys.length));
  const chunks: string[] = [];
  let len = 0;
  while (len < spec.length) {
    const n = keys.length >= 3 ? 3 : 2;
    const chunk = Array.from({ length: n }, () => pick(keys, spec.rng)).join('');
    if (new Set(chunk).size === 1) continue;
    chunks.push(chunk, chunk);
    len += chunk.length * 2 + 2;
  }
  return chunks.join(' ');
}

const BUILDERS: Record<GenMode, (s: GenSpec) => string> = {
  words: buildWords, pseudo: buildPseudo, sentences: buildSentences, paragraph: buildParagraph, quote: buildQuote,
  numbers: buildNumbers, symbols: buildSymbols, code: buildCode, custom: buildCustom, keys: buildKeys,
};

/** Generate several candidates, score them, and return the best one that is readable enough. */
export function generate(spec: GenSpec): Generated {
  const layout = spec.layout ?? QWERTY;
  const n = spec.candidates ?? 12;
  const minNat = MIN_NATURAL[spec.mode] ?? 0;
  type Cand = { text: string; score: TextScore; obj: number };
  let best: Cand | null = null;
  let bestAny: Cand | null = null;
  for (let i = 0; i < n; i++) {
    const text = BUILDERS[spec.mode](spec);
    if (!text) continue;
    const score = scoreText(text, spec.targets, layout, { skipNatural: SKIP_NATURAL.has(spec.mode) || (!!spec.lang && spec.lang.id !== 'en'), pseudo: spec.mode === 'pseudo' });
    const lenPen = Math.abs(text.length - spec.length) / Math.max(1, spec.length);
    const obj = 3 * score.density + 0.5 * score.coverage + 0.4 * score.naturalness - 0.8 * Math.abs(score.difficulty - spec.difficulty) - 0.3 * Math.min(1.5, lenPen);
    const cand: Cand = { text, score, obj };
    if (!bestAny || obj > bestAny.obj) bestAny = cand;
    if (score.naturalness >= minNat && (!best || obj > best.obj)) best = cand;
  }
  const pickd = best ?? bestAny;
  if (!pickd) return { text: 'the quick brown fox', mode: spec.mode, score: scoreText('the quick brown fox', spec.targets, layout), note: 'fallback' };
  const note = pickd.score.hits.length ? `Aims at: ${pickd.score.hits.slice(0, 4).map((h) => h.id.slice(h.id.indexOf(':') + 1)).join(', ')}` : 'General practice';
  return { text: pickd.text, mode: spec.mode, score: pickd.score, note };
}
export { shuffle };
