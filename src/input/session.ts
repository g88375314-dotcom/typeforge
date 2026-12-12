import type { Keystroke, Metrics, Modifiers } from '../core/types.ts';
import { computeMetrics } from '../analytics/metrics.ts';
import { classifyKeystroke } from './classifier.ts';
import { keyForCode, QWERTY, type Layout } from './layouts.ts';

export interface KeyEvt {
  key: string; code: string; t: number;
  shift?: boolean; ctrl?: boolean; alt?: boolean; meta?: boolean;
  repeat?: boolean; trusted?: boolean; composing?: boolean;
}
export interface SessionOptions {
  layout?: Layout;
  /** continue: wrong keys advance the cursor. stop: wrong keys are logged but the cursor waits. */
  errorMode?: 'continue' | 'stop';
  backspace?: 'allow' | 'block';
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph', 'Dead', 'Process', 'Unidentified']);

/** Pure typing-session engine: feed it timestamped events, read back keystrokes and metrics. No DOM. */
export class TypingSession {
  readonly expected: string;
  readonly keystrokes: Keystroke[] = [];
  readonly layout: Layout;
  readonly errorMode: 'continue' | 'stop';
  readonly backspaceMode: 'allow' | 'block';
  private typedArr: string[] = [];
  private entryIdx: number[] = [];          // keystroke index behind each typed char
  private pendingStop: Keystroke | null = null;
  private lastDownT: number | null = null;
  private lastUpT: number | null = null;
  private openDown = new Map<string, number>(); // code -> keystroke index awaiting keyup
  startT: number | null = null;
  endT: number | null = null;
  finished = false;
  blockedSynthetic = 0;
  ignoredRepeats = 0;

  constructor(expected: string, opts: SessionOptions = {}) {
    this.expected = expected;
    this.layout = opts.layout ?? QWERTY;
    this.errorMode = opts.errorMode ?? 'continue';
    this.backspaceMode = opts.backspace ?? 'allow';
  }

  get typed(): string { return this.typedArr.join(''); }
  get length(): number { return this.typedArr.length; }

  keyDown(ev: KeyEvt): void {
    if (this.finished) return;
    if (ev.trusted === false) { this.blockedSynthetic++; return; }   // synthetic/automated event
    if (ev.composing) return;                                         // IME handled via composition()
    if (ev.repeat) { this.ignoredRepeats++; return; }                 // held key never repeats characters
    if (MODIFIER_KEYS.has(ev.key)) return;
    if (ev.ctrl || ev.meta || ev.alt) return;                         // shortcuts, not typing
    const mods: Modifiers = { shift: !!ev.shift, ctrl: false, alt: false, meta: false };

    if (ev.key === 'Backspace') { this.backspace(ev, mods); return; }
    const ch = ev.key === 'Enter' ? '\n' : ev.key.length === 1 ? ev.key : null;
    if (ch === null) return;
    this.commit(ch, ev.key, ev.code, ev.t, mods, 'char');
  }

  keyUp(code: string, t: number): void {
    this.lastUpT = t;
    const idx = this.openDown.get(code);
    if (idx !== undefined) {
      const k = this.keystrokes[idx]!;
      k.dwell = t - k.t;
      this.openDown.delete(code);
    }
  }

  /** Text committed by an IME composition. */
  composition(text: string, t: number): void {
    for (const ch of text) { if (this.finished) break; this.commit(ch, ch, 'IME', t, { shift: false, ctrl: false, alt: false, meta: false }, 'ime'); }
  }

  /** End the session now (time-limit tests). */
  finish(t: number): void {
    if (this.finished) return;
    this.finished = true;
    this.endT = t;
  }

  metrics(now?: number): Metrics {
    const end = this.endT ?? now ?? this.lastDownT;
    return computeMetrics({ keystrokes: this.keystrokes, expected: this.expected, typed: this.typed, startT: this.startT, endT: end });
  }

  private base(t: number, key: string, code: string, mods: Modifiers) {
    const latency = this.lastDownT === null ? null : t - this.lastDownT;
    const flight = this.lastUpT === null ? null : t - this.lastUpT;
    this.lastDownT = t;
    return { i: this.keystrokes.length, t, key, code, mods, latency, flight, dwell: null as number | null };
  }

  private commit(ch: string, key: string, code: string, t: number, mods: Modifiers, kind: 'char' | 'ime'): void {
    if (this.startT === null) this.startT = t;
    const pos = this.typedArr.length;
    const exp = this.expected[pos] ?? null;
    const prev = this.typedArr.length ? this.typedArr[this.typedArr.length - 1]! : null;
    const correct = exp !== null && ch === exp;
    const ks: Keystroke = {
      ...this.base(t, key, code, mods), char: ch, kind, pos, expected: exp, correct,
      finger: keyForCode(this.layout, code)?.finger,
    };
    if (!correct && exp !== null) ks.errorKind = classifyKeystroke(this.layout, exp, ch, code, prev) ?? 'substitution';
    this.keystrokes.push(ks);
    this.openDown.set(code, ks.i);

    if (!correct && this.errorMode === 'stop') {
      this.pendingStop ??= ks;               // cursor waits for the right key
      return;
    }
    if (correct && this.pendingStop) {
      this.pendingStop.corrected = true;
      this.pendingStop.correctionMs = t - this.pendingStop.t;
      this.pendingStop = null;
    }
    this.typedArr.push(ch);
    this.entryIdx.push(ks.i);
    if (this.typedArr.length >= this.expected.length) this.finish(t);
  }

  private backspace(ev: KeyEvt, mods: Modifiers): void {
    if (this.backspaceMode === 'block' || this.startT === null) return;
    const ks: Keystroke = {
      ...this.base(ev.t, ev.key, ev.code, mods), char: null, kind: 'backspace',
      pos: this.typedArr.length, expected: null, correct: false,
    };
    this.keystrokes.push(ks);
    this.openDown.set(ev.code, ks.i);
    if (!this.typedArr.length) return;
    this.typedArr.pop();
    const erased = this.keystrokes[this.entryIdx.pop()!]!;
    if (!erased.correct && !erased.corrected) {
      erased.corrected = true;
      erased.correctionMs = ev.t - erased.t;
    }
  }
}
