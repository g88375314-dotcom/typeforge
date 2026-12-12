import type { ErrorKind } from '../core/types.ts';
import { handOf, keyForChar, keyForCode, type Layout } from './layouts.ts';

const isLetter = (c: string) => c.length === 1 && c.toLowerCase() !== c.toUpperCase();

/**
 * Live classification of ONE wrong keystroke. Order matters: the most specific, most
 * informative explanation wins. Returns null when typed === expected.
 */
export function classifyKeystroke(
  layout: Layout,
  expected: string,
  typed: string,
  code: string,
  prevTyped: string | null,
): ErrorKind | null {
  if (typed === expected) return null;

  const exp = keyForChar(layout, expected);
  const pressed = keyForCode(layout, code) ?? keyForChar(layout, typed)?.key;
  const typedKey = keyForChar(layout, typed)?.key;

  // Same physical key, wrong Shift state: a/A, ;/:, 1/!
  if (exp && typedKey && exp.key.code === typedKey.code) return 'shift-case';
  // Physical key is the one that WOULD give `expected` on the assumed layout, yet it produced
  // something else -> the OS layout differs from the layout we assumed.
  if (exp && exp.key.code === code) return 'layout-confusion';
  // Repeated the previous character instead of advancing.
  if (prevTyped !== null && typed === prevTyped) return 'double-letter';
  // Punctuation / number-row slips (either side is a non-letter, non-space).
  const special = (c: string) => c !== ' ' && !isLetter(c);
  if (special(expected) || special(typed)) return 'punct-number';

  if (exp && pressed) {
    if (layout.neighbors.get(exp.key.code)?.has(pressed.code)) return 'adjacent-slip';
    if (exp.key.finger === pressed.finger) return 'same-finger';
    const he = handOf(exp.key.finger);
    const hp = handOf(pressed.finger);
    if (he !== 'T' && hp !== 'T' && he !== hp) return 'wrong-hand';
  }
  return 'substitution';
}

/* ---------------- post-hoc alignment (omission / insertion / transposition) ---------------- */

export type AlignOp =
  | { op: 'match' | 'sub'; ei: number; tj: number }
  | { op: 'del'; ei: number }        // expected char never typed (omission)
  | { op: 'ins'; tj: number }        // extra typed char (insertion)
  | { op: 'trans'; ei: number; tj: number }; // two chars swapped (consumes 2 on each side)

/** Optimal-string-alignment (Damerau-Levenshtein) with backtrace. */
export function alignTexts(expected: string, typed: string): AlignOp[] {
  const n = expected.length;
  const m = typed.length;
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 0; i <= n; i++) d[i]![0] = i;
  for (let j = 0; j <= m; j++) d[0]![j] = j;
  const canTrans = (i: number, j: number) =>
    i > 1 && j > 1 && expected[i - 1] === typed[j - 2] && expected[i - 2] === typed[j - 1] && expected[i - 1] !== expected[i - 2];

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sub = d[i - 1]![j - 1]! + (expected[i - 1] === typed[j - 1] ? 0 : 1);
      let best = Math.min(sub, d[i - 1]![j]! + 1, d[i]![j - 1]! + 1);
      if (canTrans(i, j)) best = Math.min(best, d[i - 2]![j - 2]! + 1);
      d[i]![j] = best;
    }
  }
  const ops: AlignOp[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const cur = d[i]![j]!;
    if (i > 0 && j > 0 && expected[i - 1] === typed[j - 1] && cur === d[i - 1]![j - 1]!) {
      ops.push({ op: 'match', ei: i - 1, tj: j - 1 }); i--; j--;
    } else if (canTrans(i, j) && cur === d[i - 2]![j - 2]! + 1) {
      ops.push({ op: 'trans', ei: i - 2, tj: j - 2 }); i -= 2; j -= 2;
    } else if (i > 0 && j > 0 && cur === d[i - 1]![j - 1]! + 1) {
      ops.push({ op: 'sub', ei: i - 1, tj: j - 1 }); i--; j--;
    } else if (i > 0 && cur === d[i - 1]![j]! + 1) {
      ops.push({ op: 'del', ei: i - 1 }); i--;
    } else {
      ops.push({ op: 'ins', tj: j - 1 }); j--;
    }
  }
  return ops.reverse();
}

export interface AlignmentSummary {
  match: number; substitution: number; omission: number; insertion: number; transposition: number;
}

export function summarizeAlignment(ops: AlignOp[]): AlignmentSummary {
  const s: AlignmentSummary = { match: 0, substitution: 0, omission: 0, insertion: 0, transposition: 0 };
  for (const o of ops) {
    if (o.op === 'match') s.match++;
    else if (o.op === 'sub') s.substitution++;
    else if (o.op === 'del') s.omission++;
    else if (o.op === 'ins') s.insertion++;
    else s.transposition++;
  }
  return s;
}
