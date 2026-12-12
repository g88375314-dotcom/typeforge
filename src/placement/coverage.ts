import { handOf, keyForChar, QWERTY, type Layout } from '../input/layouts.ts';

const isLetter = (c: string) => c.length === 1 && c.toLowerCase() !== c.toUpperCase();
const keyName = (c: string) => (c === ' ' ? 'space' : isLetter(c) ? c.toLowerCase() : c);

/** Which skill items (and how many times) does typing `text` exercise? Mirrors items.ts without needing a session. */
export function coverageOf(text: string, layout: Layout = QWERTY): Map<string, number> {
  const out = new Map<string, number>();
  const add = (id: string) => out.set(id, (out.get(id) ?? 0) + 1);
  for (let i = 0; i < text.length; i++) {
    const e = text[i]!;
    if (e === '\n') continue;
    const p1 = i > 0 ? text[i - 1]! : '';
    const p2 = i > 1 ? text[i - 2]! : '';
    const def = keyForChar(layout, e);
    add(`key:${keyName(e)}`);
    if (def) {
      add(`finger:${def.key.finger}`);
      if (def.shift) add(`shift:${isLetter(e) ? 'cap' : 'sym'}`);
      const prev = p1 ? keyForChar(layout, p1) : undefined;
      if (prev && p1 !== ' ' && e !== ' ') add(`hand:${handOf(prev.key.finger) === handOf(def.key.finger) ? 'same' : 'alt'}`);
    }
    if (/\d/.test(e)) add(`number:${e}`);
    else if (e !== ' ' && !isLetter(e)) add(`punct:${e}`);
    if (p1 === e && isLetter(e)) add(`double:${e}${e}`);
    if (isLetter(e) && isLetter(p1)) {
      add(`bigram:${(p1 + e).toLowerCase()}`);
      if (isLetter(p2)) add(`trigram:${(p2 + p1 + e).toLowerCase()}`);
    }
  }
  for (const m of text.matchAll(/[A-Za-z']+/g)) if (m[0].length >= 2) add(`word:${m[0].toLowerCase()}`);
  return out;
}
