import { alignTexts } from '../input/classifier.ts';
import { handOf, keyForChar, QWERTY, type Layout } from '../input/layouts.ts';
import { PAUSE_MS } from '../analytics/metrics.ts';
import type { TypingSession } from '../input/session.ts';

/** One observation of one skill item (a key, bigram, word, ...). `ms` is null when timing is unreliable. */
export interface Obs { id: string; ms: number | null; err: boolean }
export interface TagObs { tag: string; err: boolean }
export interface Extraction { obs: Obs[]; tags: TagObs[]; keystrokes: number; errors: number }

const isLetter = (c: string) => c.length === 1 && c.toLowerCase() !== c.toUpperCase();
const keyName = (c: string) => (c === ' ' ? 'space' : isLetter(c) ? c.toLowerCase() : c);
export const ROW_NAMES = ['number', 'top', 'home', 'bottom', 'space'];

/** Turn a finished session into skill-item observations. Timing is only trusted for correct keys that
 *  did not directly follow a backspace and were not preceded by a long pause. */
export function extractObservations(s: TypingSession, scenario: string, layout: Layout = QWERTY): Extraction {
  const text = s.expected;
  const obs: Obs[] = [];
  const tags: TagObs[] = [];
  const ks = s.keystrokes;
  const wordAcc = new Map<number, { word: string; ms: number[]; err: boolean; n: number }>();

  // word index by position
  const wordAt: (number | null)[] = new Array(text.length).fill(null);
  const words: { start: number; word: string }[] = [];
  for (const m of text.matchAll(/[A-Za-z']+/g)) {
    if (m[0].length >= 2) { words.push({ start: m.index!, word: m[0].toLowerCase() }); for (let i = 0; i < m[0].length; i++) wordAt[m.index! + i] = words.length - 1; }
  }

  let keystrokes = 0, errors = 0;
  for (let i = 0; i < ks.length; i++) {
    const k = ks[i]!;
    if (k.kind === 'backspace' || k.expected === null) continue;
    const e = k.expected;
    if (e === '\n') continue;
    const pos = k.pos;
    const prevKs = ks[i - 1];
    const timingOk = k.latency !== null && k.latency <= PAUSE_MS && prevKs?.kind !== 'backspace';
    const err = !k.correct;
    const ms = !err && timingOk ? k.latency : null;
    keystrokes++; if (err) errors++;

    const add = (id: string) => obs.push({ id, ms, err });
    const p1 = pos > 0 ? text[pos - 1]! : '';
    const p2 = pos > 1 ? text[pos - 2]! : '';
    const def = keyForChar(layout, e);

    add(`key:${keyName(e)}`);
    add(`scenario:${scenario}`);
    if (def) {
      add(`finger:${def.key.finger}`);
      if (def.shift) add(`shift:${isLetter(e) ? 'cap' : 'sym'}`);
      const prevDef = p1 ? keyForChar(layout, p1) : undefined;
      if (prevDef && p1 !== ' ' && e !== ' ') add(`hand:${handOf(prevDef.key.finger) === handOf(def.key.finger) ? 'same' : 'alt'}`);
      tags.push({ tag: `finger:${def.key.finger}`, err }, { tag: `fr:${def.key.finger}:${def.key.row}`, err });
    }
    if (/\d/.test(e)) add(`number:${e}`);
    else if (e !== ' ' && !isLetter(e)) add(`punct:${e}`);
    if (p1 === e && isLetter(e)) add(`double:${e}${e}`);
    if (isLetter(e) && isLetter(p1)) {
      add(`bigram:${(p1 + e).toLowerCase()}`);
      if (isLetter(p2)) add(`trigram:${(p2 + p1 + e).toLowerCase()}`);
    }
    if (err) {
      if (k.errorKind) tags.push({ tag: `kind:${k.errorKind}`, err: true });
      if (k.char) tags.push({ tag: `conf:${keyName(e)}>${keyName(k.char)}`, err: true });
    } else if (def) {
      tags.push({ tag: `kind:ok`, err: false });
    }

    const wi = wordAt[pos];
    if (wi !== null && wi !== undefined) {
      const w = wordAcc.get(wi) ?? { word: words[wi]!.word, ms: [], err: false, n: 0 };
      w.n++; if (err) w.err = true; else if (ms !== null) w.ms.push(ms);
      wordAcc.set(wi, w);
    }
  }
  for (const w of wordAcc.values()) {
    const ok = w.ms.length >= Math.ceil(w.word.length / 2);
    obs.push({ id: `word:${w.word}`, ms: ok && !w.err ? w.ms.reduce((a, b) => a + b, 0) / w.ms.length : null, err: w.err });
  }

  // Transpositions found by aligning the FINAL text (th -> ht).
  for (const op of alignTexts(text, s.typed)) {
    if (op.op === 'trans') tags.push({ tag: `trans:${text.slice(op.ei, op.ei + 2).toLowerCase()}`, err: true });
  }
  return { obs, tags, keystrokes, errors };
}
