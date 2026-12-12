import { LAYOUTS, type Layout } from './layouts.ts';

/** A (physical key, produced character) pair, taken from keydown events or navigator.keyboard.getLayoutMap(). */
export interface KeyPair { code: string; key: string }
export type Script = 'latin' | 'arabic' | 'urdu' | 'devanagari' | 'other';
export interface Detection {
  layoutId: string | null;        // null when the script is not Latin (native-script courses arrive in Stage 6)
  script: Script;
  confidence: number;             // 0..1
  evidence: number;               // number of discriminating key presses seen
  ranking: { id: string; score: number }[];
  physical: 'ansi' | 'iso' | 'jis' | 'unknown';
}

const URDU_ONLY = /[ٹڈڑںھےگچپژ]/;
const ARABIC = /[\u0600-\u06FF]/;
const DEVANAGARI = /[\u0900-\u097F]/;

export function detectScript(pairs: KeyPair[]): Script {
  const all = pairs.map((p) => p.key).join('');
  if (DEVANAGARI.test(all)) return 'devanagari';
  if (ARABIC.test(all)) return URDU_ONLY.test(all) ? 'urdu' : 'arabic';
  return 'latin';
}

const scoreLayout = (l: Layout, pairs: KeyPair[]) => {
  let seen = 0, ok = 0;
  for (const p of pairs) {
    const k = l.byCode.get(p.code);
    if (!k || p.key.length !== 1) continue;
    seen++;
    if (p.key === k.base || p.key === k.shift) ok++;
  }
  return seen ? ok / seen : 0;
};

/** Which layout explains the (code -> character) pairs best? Layout-agnostic: works for any keycaps. */
export function detectLayout(pairs: KeyPair[], physical: Detection['physical'] = 'unknown'): Detection {
  const script = detectScript(pairs);
  const layouts = Object.values(LAYOUTS);
  const usable = pairs.filter((p) => p.key.length === 1 && layouts.some((l) => l.byCode.has(p.code)));
  const evidence = usable.filter((p) => layouts.some((l) => { const k = l.byCode.get(p.code); return !k || (p.key !== k.base && p.key !== k.shift); })).length;
  if (script !== 'latin') {
    const ar = LAYOUTS.arabic;
    const fit = script === 'arabic' && ar ? scoreLayout(ar, pairs.filter((p) => p.key.length === 1)) : 0;
    return { layoutId: fit >= 0.7 ? 'arabic' : null, script, confidence: fit >= 0.7 ? Math.min(0.95, fit) : 0.9, evidence, ranking: [], physical };
  }

  const ranking = layouts.map((l) => ({ id: l.id, score: scoreLayout(l, usable) })).sort((a, b) => b.score - a.score);
  const best = ranking[0]!, second = ranking[1];
  // With no discriminating presses every layout "fits"; fall back to QWERTY with low confidence.
  if (!usable.length || evidence < 2 && best.score === (second?.score ?? 0)) {
    return { layoutId: 'qwerty', script, confidence: usable.length ? 0.4 : 0, evidence, ranking, physical };
  }
  // Evidence ratio between the top two layouts: presses that only the winner explains vs only the runner-up explains.
  const lay = (id: string) => layouts.find((l) => l.id === id)!;
  const fits = (l: Layout, p: KeyPair) => { const k = l.byCode.get(p.code); return !!k && (p.key === k.base || p.key === k.shift); };
  let forBest = 0, forSecond = 0;
  if (second) for (const p of usable) {
    const a = fits(lay(best.id), p), b = fits(lay(second.id), p);
    if (a && !b) forBest++; else if (b && !a) forSecond++;
  }
  let confidence = (forBest + 1) / (forBest + forSecond + 2);
  if (best.score < 0.8) confidence *= best.score;           // nothing explains the presses well
  // Tie: these presses cannot tell the top layouts apart (e.g. QWERTY and Spanish share all their letters).
  // QWERTY is listed first, so it wins ties; say so honestly with moderate confidence and ask the user to confirm.
  if (forBest === 0 && forSecond === 0) confidence = evidence >= 4 ? 0.7 : 0.4;
  return { layoutId: best.id, script, confidence, evidence, ranking, physical };
}

/** From navigator.keyboard.getLayoutMap() (Chromium). Instant, no typing needed. */
export function detectFromLayoutMap(map: ReadonlyMap<string, string>): Detection {
  const pairs: KeyPair[] = [...map.entries()].map(([code, key]) => ({ code, key }));
  const physical = map.has('IntlYen') ? 'jis' : map.has('IntlBackslash') ? 'iso' : 'ansi';
  return detectLayout(pairs, physical);
}
