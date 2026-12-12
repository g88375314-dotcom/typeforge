import { BIGRAMS } from '../data/ngrams.ts';
import { NOUNS, VERBS_I, VERBS_T, ADJ, ADV, PREP, SENTENCES, QUOTES } from '../data/corpus.ts';
import { WORDS } from '../data/words.ts';
import { coverageOf } from '../placement/coverage.ts';
import { handOf, keyForChar, QWERTY, type Layout } from '../input/layouts.ts';
import type { Targets } from './targets.ts';

export interface TextScore {
  density: number;       // target weight hit per character (higher = more on-target)
  coverage: number;      // share of target weight present at least once
  difficulty: number;    // 0 (easy) .. 1 (hard)
  naturalness: number;   // 0..1 readability: real words + pronounceable letter sequences
  length: number;
  hits: { id: string; count: number }[];
}

const RANK = new Map(WORDS.map((w, i) => [w, i]));
const KNOWN = new Set<string>([...WORDS, ...NOUNS, ...VERBS_I, ...VERBS_T, ...ADJ, ...ADV, ...PREP]);
for (const s of [...SENTENCES, ...QUOTES]) for (const w of s.toLowerCase().match(/[a-z']+/g) ?? []) KNOWN.add(w);

// Conditional letter-bigram log-probabilities from the generated n-gram table.
const rowSum = new Map<string, number>();
for (const [k, v] of Object.entries(BIGRAMS)) rowSum.set(k[0]!, (rowSum.get(k[0]!) ?? 0) + v);
const logP = (a: string, b: string) => Math.log(((BIGRAMS[a + b] ?? 0) + 0.5) / ((rowSum.get(a) ?? 0) + 0.5 * 27));

/** 0..1: how pronounceable / English-like a single word is, from the letter-bigram model. */
export function pronounceability(word: string): number {
  const w = `^${word.toLowerCase()}$`;
  let s = 0;
  for (let i = 0; i + 1 < w.length; i++) s += logP(w[i]!, w[i + 1]!);
  const avg = s / (w.length - 1);
  return Math.min(1, Math.max(0, (avg + 4.8) / 3.2));       // about -4.8 (gibberish) .. -1.6 (very English)
}

export const isKnownWord = (w: string) => KNOWN.has(w.toLowerCase());

export function scoreText(text: string, targets: Targets, layout: Layout = QWERTY, opts: { skipNatural?: boolean; pseudo?: boolean } = {}): TextScore {
  const cov = coverageOf(text, layout);
  let hit = 0, covered = 0;
  const hits: { id: string; count: number }[] = [];
  for (const [id, w] of targets.weights) {
    const c = cov.get(id) ?? 0;
    if (c > 0) { hit += w * c; covered += w; hits.push({ id, count: c }); }
  }
  hits.sort((a, b) => b.count * (targets.weights.get(b.id) ?? 0) - a.count * (targets.weights.get(a.id) ?? 0));
  const len = Math.max(1, text.length);

  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  let natural = 1;
  if (!opts.skipNatural && words.length) {
    const known = words.filter(isKnownWord).length / words.length;
    const letter = words.reduce((s, w) => s + pronounceability(w), 0) / words.length;
    natural = opts.pseudo ? letter : 0.65 * known + 0.35 * letter;
  }
  return { density: hit / len, coverage: covered, difficulty: difficultyOf(text, layout), naturalness: natural, length: text.length, hits: hits.slice(0, 6) };
}

/** Mean word length, hard-key share (pinkies, number row, shifted keys), same-finger pairs, and word rarity. */
export function difficultyOf(text: string, layout: Layout = QWERTY): number {
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  const avgLen = words.length ? words.reduce((s, w) => s + w.length, 0) / words.length : 5;
  let hard = 0, sfb = 0, pairs = 0, n = 0;
  let prev: ReturnType<typeof keyForChar>;
  for (const ch of text) {
    const k = keyForChar(layout, ch);
    if (!k) { prev = undefined; continue; }
    n++;
    if (k.shift || k.key.row === 0 || k.key.finger === 'L5' || k.key.finger === 'R5' || !/[a-z ]/.test(ch)) hard++;
    if (prev && ch !== ' ') {
      pairs++;
      if (prev.key.finger === k.key.finger && prev.key.code !== k.key.code && handOf(k.key.finger) !== 'T') sfb++;
    }
    prev = k;
  }
  const rarity = words.length ? words.filter((w) => (RANK.get(w) ?? 2000) > 400).length / words.length : 0.3;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return clamp(0.3 * clamp((avgLen - 3) / 5) + 0.25 * clamp(hard / Math.max(1, n) / 0.45) + 0.2 * clamp(sfb / Math.max(1, pairs) / 0.12) + 0.25 * rarity);
}
