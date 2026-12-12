import type { CodeLang } from '../data/corpus.ts';
import { languageById, type Language } from '../data/languages.ts';
import { generate } from '../generator/generate.ts';
import { Targets } from '../generator/targets.ts';
import { LAYOUTS, NUMPAD, type Layout } from '../input/layouts.ts';
import { normalizeForTyping } from '../library/import.ts';
import type { LearnerModel } from '../model/learner.ts';
import { pick, pickWeighted, type Rng } from '../util/rand.ts';

export type ModeId = 'free' | 'timed' | 'words' | 'quote' | 'zen' | 'custom' | 'code' | 'numbers' | 'library';
export const MODES: { id: ModeId; label: string; blurb: string }[] = [
  { id: 'free', label: 'Free', blurb: 'A sentence or two aimed at your weak spots.' },
  { id: 'timed', label: 'Timed', blurb: 'Type as much as you can before the clock runs out.' },
  { id: 'words', label: 'Word count', blurb: 'A fixed number of words.' },
  { id: 'quote', label: 'Quote', blurb: 'A short saying or proverb.' },
  { id: 'zen', label: 'Zen', blurb: 'A calm paragraph with no timer.' },
  { id: 'custom', label: 'Custom', blurb: 'Your own text.' },
  { id: 'code', label: 'Code', blurb: 'Several lines of code.' },
  { id: 'numbers', label: 'Numbers', blurb: 'Digits and arithmetic, top row or keypad.' },
  { id: 'library', label: 'Library', blurb: 'Type through a book or document, with your place saved.' },
];
export const TIMED_OPTIONS = [15, 30, 60, 180, 300];
export const WORD_COUNTS = [10, 25, 50, 100];

export interface ModeConfig { id: ModeId; seconds: number; wordCount: number; lang: string; codeLang: CodeLang; numpad: boolean; customText: string }
export const DEFAULT_MODE: ModeConfig = { id: 'free', seconds: 60, wordCount: 25, lang: 'en', codeLang: 'js', numpad: false, customText: '' };

export interface ModeSpec {
  text: string; timeLimitMs: number | null; layout: Layout;
  errorMode: 'continue' | 'stop'; backspace: 'allow' | 'block';
  showTimer: boolean; label: string; rtl: boolean; scroll: boolean; lang: Language;
  /** Why no text could be produced (empty custom text, finished document...). */
  error?: string;
}
export interface ModeCtx { model: LearnerModel; layout: Layout; rng: Rng; avoid?: ReadonlySet<string>; libraryPassage?: () => string | null }

/** Non-Latin languages need their own layout (Arabic table, or the browser-detected one). Latin languages use the user's layout. */
export function layoutForLanguage(lang: Language, base: Layout): Layout {
  if (lang.script === 'latin') return base;
  return (lang.layout ? LAYOUTS[lang.layout] : undefined) ?? base;
}

function numpadText(rng: Rng, length: number, targets: Targets): string {
  const dw = '0123456789'.split('').map((d) => 1 + 40 * ((targets.weights.get(`number:${d}`) ?? 0) + (targets.weights.get(`key:${d}`) ?? 0)));
  const dg = () => pickWeighted('0123456789'.split(''), dw, rng);
  const num = (n: number) => Array.from({ length: n }, dg).join('');
  const gens = [() => num(3 + Math.floor(rng() * 4)), () => `${num(2)}.${num(2)}`, () => `${num(2)}+${num(2)}`, () => `${num(3)}-${num(2)}`, () => `${num(2)}*${num(1)}`, () => `${num(3)}/${num(1)}`, () => `${num(1)}.${num(3)}`];
  const out: string[] = [];
  let len = 0;
  while (len < length) { const s = pick(gens, rng)(); out.push(s); len += s.length + 1; }
  return out.join(' ');
}

export function buildMode(cfg: ModeConfig, ctx: ModeCtx): ModeSpec {
  const lang = languageById(cfg.lang);
  const layout = layoutForLanguage(lang, ctx.layout);
  const targets = Targets.fromModel(ctx.model, { layout });
  const base = { layout, errorMode: 'continue' as const, backspace: 'allow' as const, showTimer: true, rtl: lang.dir === 'rtl', scroll: false, lang, timeLimitMs: null as number | null };
  const gen = (mode: Parameters<typeof generate>[0]['mode'], length: number, extra: Partial<Parameters<typeof generate>[0]> = {}) =>
    generate({ mode, targets, rng: ctx.rng, length, difficulty: 0.4, layout, avoid: ctx.avoid, lang, ...extra }).text;

  switch (cfg.id) {
    case 'timed': {
      const text = gen('words', cfg.seconds * 13 + 60, { difficulty: 0.45, candidates: 1 });
      return { ...base, text, timeLimitMs: cfg.seconds * 1000, scroll: true, label: cfg.seconds >= 60 ? `${cfg.seconds / 60} minute test` : `${cfg.seconds} second test` };
    }
    case 'words': {
      const words = gen('words', cfg.wordCount * 9, { candidates: 1 }).split(' ').slice(0, cfg.wordCount);
      return { ...base, text: words.join(' '), scroll: cfg.wordCount > 40, label: `${cfg.wordCount} words` };
    }
    case 'quote': return { ...base, text: gen('quote', 80, { difficulty: 0.3 }), label: 'Quote' };
    case 'zen': return { ...base, text: gen('paragraph', 230, { difficulty: 0.3 }), showTimer: false, scroll: true, label: 'Zen' };
    case 'code': {
      const lines: string[] = [];
      for (let i = 0; i < 4; i++) lines.push(gen('code', 56, { codeLang: cfg.codeLang, lang: undefined, candidates: 4 }));
      return { ...base, text: lines.join('\n'), lang: languageById('en'), rtl: false, scroll: true, label: `Code (${cfg.codeLang})` };
    }
    case 'numbers': {
      if (cfg.numpad) return { ...base, layout: NUMPAD, text: numpadText(ctx.rng, 70, targets), lang: languageById('en'), rtl: false, label: 'Numeric keypad' };
      return { ...base, text: gen('numbers', 80, { lang: undefined }), lang: languageById('en'), rtl: false, label: 'Numbers' };
    }
    case 'custom': {
      const text = normalizeForTyping(cfg.customText).slice(0, 2000);
      if (!text) return { ...base, text: '', error: 'Paste or import some text first.', label: 'Custom text' };
      return { ...base, text, scroll: text.length > 220, label: 'Your text' };
    }
    case 'library': {
      const p = ctx.libraryPassage?.() ?? null;
      if (!p) return { ...base, text: '', error: 'Choose a document in your library, or import one.', label: 'Library' };
      return { ...base, text: p, showTimer: true, scroll: p.length > 220, label: 'Library' };
    }
    default: return { ...base, text: gen('sentences', 110), label: 'Free typing' };
  }
}
