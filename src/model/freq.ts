/**
 * Approximate English frequencies (per ~1000 characters) used to weight weaknesses by how often the item
 * really occurs. Stage 4 replaces word/n-gram data with the bundled frequency-ranked corpus.
 */
const LETTER: Record<string, number> = { e: 127, t: 91, a: 82, o: 75, i: 70, n: 67, s: 63, h: 61, r: 60, d: 43, l: 40, c: 28, u: 28, m: 24, w: 24, f: 22, g: 20, y: 20, p: 19, b: 15, v: 10, k: 8, j: 2, x: 2, q: 1, z: 1 };
const PUNCT: Record<string, number> = { ',': 12, '.': 10, "'": 4, '"': 3, '-': 3, '?': 1.5, '!': 1, ';': 1, ':': 1, '(': 0.8, ')': 0.8 };
const BIGRAM: Record<string, number> = { th: 27, he: 23, in: 20, er: 18, an: 16, re: 14, on: 14, at: 12, en: 12, nd: 12, ti: 11, es: 11, or: 11, te: 10, of: 10, ed: 10, is: 9, it: 9, al: 9, ar: 9, st: 9, to: 9, nt: 9, ng: 8, se: 8, ha: 8, as: 8, ou: 8, io: 7, le: 7, ve: 7, co: 6, me: 6, de: 6, hi: 6, ri: 6, ro: 6, ic: 6, ne: 6, ea: 6, ra: 6, ce: 6 };
const TRIGRAM: Record<string, number> = { the: 18, and: 7, ing: 7, ion: 4, tio: 4, ent: 4, ati: 3, for: 3, her: 3, ter: 3, hat: 3, tha: 3, ere: 3, ate: 3, his: 3, con: 3, res: 3, ver: 3, all: 3, ons: 2.5 };
const WORD: Record<string, number> = { the: 60, of: 30, and: 28, to: 26, a: 21, in: 20, is: 10, that: 10, it: 9, for: 9, was: 8, on: 8, with: 7, as: 7, be: 7, at: 6, by: 6, this: 6, have: 6, from: 5, or: 5, an: 5, they: 5, you: 5, not: 5, are: 5, his: 4, but: 4, had: 4, we: 4 };

export type FreqCategory = 'key' | 'bigram' | 'trigram' | 'word' | 'shift' | 'punct' | 'number' | 'double';

export function frequency(id: string): number {
  const i = id.indexOf(':');
  const cat = id.slice(0, i);
  const name = id.slice(i + 1);
  switch (cat) {
    case 'key': return name === 'space' ? 180 : (LETTER[name] ?? PUNCT[name] ?? (/\d/.test(name) ? 2 : 1));
    case 'bigram': return BIGRAM[name] ?? 1;
    case 'trigram': return TRIGRAM[name] ?? 0.5;
    case 'word': return WORD[name] ?? 0.3;
    case 'shift': return name === 'cap' ? 25 : 3;
    case 'punct': return PUNCT[name] ?? 1;
    case 'number': return 2;
    case 'double': return 4;
    default: return 0;   // finger / hand / scenario are diagnostics, not trainable items
  }
}
export const isTrainable = (id: string) => frequency(id) > 0;
