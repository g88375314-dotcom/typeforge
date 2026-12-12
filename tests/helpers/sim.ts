import { TypingSession } from '../../src/input/session.ts';
import { keyForChar, QWERTY } from '../../src/input/layouts.ts';

export function mulberry32(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export interface Typist {
  baseMs: number;                          // typical inter-key time
  jitter: number;                          // +- fraction of timing noise
  fingerMult?: Record<string, number>;     // e.g. { L5: 1.9 } slow left pinky
  fingerErr?: Record<string, number>;      // error probability per finger
  transpose?: Record<string, number>;      // 'th' -> probability of typing 'ht' (left uncorrected)
  baseErr?: number;
  correctProb?: number;                    // chance an ordinary error is backspaced
}

const code = (ch: string) => keyForChar(QWERTY, ch)?.key.code ?? 'Unidentified';

/** Simulated typist: feeds timestamped key events into a real TypingSession. */
export function typeText(text: string, ty: Typist, rng: () => number, t0 = 1000): TypingSession {
  const s = new TypingSession(text);
  let t = t0;
  const press = (ch: string, gap: number) => { t += gap; s.keyDown({ key: ch, code: ch === 'Backspace' ? 'Backspace' : code(ch), t }); s.keyUp(ch === 'Backspace' ? 'Backspace' : code(ch), t + 70); };
  const gapFor = (ch: string) => {
    const f = keyForChar(QWERTY, ch)?.key.finger ?? 'L3';
    return ty.baseMs * (ty.fingerMult?.[f] ?? 1) * (1 + ty.jitter * (rng() * 2 - 1));
  };
  for (let i = 0; i < text.length && !s.finished; i++) {
    const ch = text[i]!;
    const pair = text.slice(i, i + 2).toLowerCase();
    if (i + 1 < text.length && (ty.transpose?.[pair] ?? 0) > rng()) {      // swapped pair, left in the text
      press(text[i + 1]!, gapFor(ch)); press(ch, gapFor(text[i + 1]!)); i++; continue;
    }
    const f = keyForChar(QWERTY, ch)?.key.finger ?? 'L3';
    const pErr = (ty.fingerErr?.[f] ?? 0) + (ty.baseErr ?? 0.02);
    if (ch !== ' ' && rng() < pErr) {
      const neighbors = [...(QWERTY.neighbors.get(code(ch)) ?? [])];
      const wrong = QWERTY.byCode.get(neighbors[Math.floor(rng() * neighbors.length)] ?? 'KeyA')!.base;
      press(wrong, gapFor(ch));
      if (rng() < (ty.correctProb ?? 0.8)) { press('Backspace', 260); press(ch, 220); }
      else { /* uncorrected */ }
      continue;
    }
    press(ch, gapFor(ch));
  }
  return s;
}

export const CORPUS = [
  'the quick brown fox jumps over the lazy dog while the sun sets slowly behind the quiet hills.',
  'practice makes progress, and steady rhythm beats sudden bursts of speed every single time.',
  'a small habit repeated daily will build a skill that sudden effort never could.',
  'when you type without looking, your fingers learn the map of the keyboard by heart.',
  'accuracy first, then speed; the fastest typists are simply the ones who rarely stop to fix mistakes.',
  'she packed her bag, locked the door, and walked to the station just before the first train arrived.',
];
