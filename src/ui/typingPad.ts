import { sound } from '../audio/engine.ts';
import { TypingSession } from '../input/session.ts';
import type { Layout } from '../input/layouts.ts';
import { h } from './dom.ts';

export interface PadOptions { errorMode: 'continue' | 'stop'; backspace: 'allow' | 'block'; layout: Layout; blind?: boolean; rtl?: boolean; scroll?: boolean }
export interface PadHooks {
  onFinish: (s: TypingSession) => void;
  onInput?: (s: TypingSession) => void;
  onRestartKey?: () => void;
  /** Every trusted printable keydown: (physical key, produced character). Used for layout detection. */
  onKeyPair?: (code: string, key: string) => void;
}

/** The precise-capture typing surface (text, caret, hidden input sink). Shared by Practice and the placement test. */
export class TypingPad {
  readonly stage = h('div', 'stage');
  private readonly textEl = h('div', 'text');
  private readonly caret = h('div', 'caret');
  private readonly ghost = h('div', 'ghost-caret');
  private readonly input = h('textarea', 'sink');
  private spans: HTMLSpanElement[] = [];
  private lastLen = 0;
  private raf = 0;
  private fired = false;
  private rtl = false;
  private _session: TypingSession | null = null;
  private readonly onResize = () => this.scheduleCaret();

  private hooks: PadHooks;

  constructor(host: HTMLElement, hooks: PadHooks, hint = '') {
    this.hooks = hooks;
    const i = this.input;
    for (const [k, v] of [['autocapitalize', 'off'], ['autocomplete', 'off'], ['autocorrect', 'off'], ['spellcheck', 'false'], ['aria-label', 'Typing input']] as const) i.setAttribute(k, v);
    this.ghost.hidden = true;
    this.textEl.append(this.caret, this.ghost);
    this.stage.append(this.textEl, i);
    if (hint) this.stage.append(h('p', 'hint', hint));
    host.append(this.stage);
    this.stage.addEventListener('pointerdown', (e) => { e.preventDefault(); sound.unlock(); i.focus(); });

    i.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' || e.key === 'Escape') { e.preventDefault(); this.hooks.onRestartKey?.(); return; }
      if (!e.isComposing && e.keyCode !== 229) e.preventDefault();      // keep the sink empty
      // The click comes first, before any session logic or DOM work, so it is as close to the key press as possible.
      if (e.isTrusted && !e.repeat && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey && !this._session?.finished) { sound.unlock(); sound.keyDown(e.key); }
      if (e.isTrusted && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) this.hooks.onKeyPair?.(e.code, e.key);
      // event.timeStamp shares performance.now()'s timeline and is stamped on receipt, so it stays
      // accurate even if this handler is delayed by a busy main thread.
      const t = e.timeStamp || performance.now();
      const before = this._session?.keystrokes.length ?? 0;
      this._session?.keyDown({ key: e.key, code: e.code, t, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, repeat: e.repeat, trusted: e.isTrusted, composing: e.isComposing });
      const ks = this._session?.keystrokes;
      if (ks && ks.length > before) { const k = ks[ks.length - 1]!; if (k.kind === 'char' && !k.correct) sound.wrongKey(); }
      this.afterInput();
    });
    i.addEventListener('keyup', (e) => { if (e.isTrusted && !this._session?.finished) sound.keyUp(e.key); this._session?.keyUp(e.code, e.timeStamp || performance.now()); });
    i.addEventListener('compositionend', (e) => { this._session?.composition(e.data, e.timeStamp || performance.now()); i.value = ''; this.afterInput(); });
    // No pasting, dropping, cutting, autocorrect insertions or context menu inside a test.
    for (const ev of ['paste', 'drop', 'cut', 'copy', 'contextmenu', 'dragover'] as const) {
      this.stage.addEventListener(ev, (e) => e.preventDefault());
      i.addEventListener(ev, (e) => e.preventDefault());
    }
    i.addEventListener('beforeinput', (e) => { if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop' || e.inputType === 'insertFromYank') e.preventDefault(); });
    i.addEventListener('focus', () => this.stage.classList.add('focused'));
    i.addEventListener('blur', () => this.stage.classList.remove('focused'));
    window.addEventListener('resize', this.onResize);
  }

  get session(): TypingSession {
    if (!this._session) throw new Error('TypingPad: load() has not been called');
    return this._session;
  }
  get hasSession(): boolean { return this._session !== null; }

  load(text: string, opts: PadOptions): void {
    this._session = new TypingSession(text, { errorMode: opts.errorMode, backspace: opts.backspace, layout: opts.layout });
    this.fired = false;
    this.textEl.replaceChildren(this.caret, this.ghost);
    this.ghost.hidden = true;
    this.spans = [...text].map((ch) => { const s = h('span', 'ch pending', ch); if (ch === '\n') { s.dataset.nl = '1'; s.className = 'ch pending nl'; } this.textEl.append(s); return s; });
    this.lastLen = 0;
    this.stage.classList.remove('done', 'typing');
    this.stage.classList.toggle('blind', !!opts.blind);
    this.stage.classList.toggle('rtl', !!opts.rtl);
    this.stage.classList.toggle('scroll', !!opts.scroll);
    this.rtl = !!opts.rtl;
    this.textEl.scrollTop = 0;
    this.input.value = '';
    this.scheduleCaret();
  }

  /** Race ghost: show a second caret at character index `idx` (null hides it). */
  setGhost(idx: number | null): void {
    if (idx === null) { this.ghost.hidden = true; return; }
    const target = this.spans[Math.min(idx, this.spans.length - 1)];
    if (!target) return;
    this.ghost.hidden = false;
    this.ghost.style.transform = `translate(${target.offsetLeft + (idx >= this.spans.length ? target.offsetWidth : 0)}px, ${target.offsetTop}px)`;
    this.ghost.style.height = `${target.offsetHeight}px`;
  }

  /** End a timed test now: the run is scored up to this moment. */
  finishNow(): void {
    if (!this._session || this._session.finished) return;
    this._session.finish(performance.now());
    this.afterInput();
  }

  focus(): void { this.input.focus(); }
  destroy(): void { window.removeEventListener('resize', this.onResize); cancelAnimationFrame(this.raf); this.stage.remove(); }

  /** Minimal DOM work per keystroke: restyle only spans that changed, move the caret once per frame. */
  private afterInput(): void {
    const s = this._session;
    if (!s) return;
    const len = s.length;
    const lo = Math.max(0, Math.min(this.lastLen, len) - 1);
    const hi = Math.min(this.spans.length - 1, Math.max(this.lastLen, len));
    const typed = s.typed;
    for (let k = lo; k <= hi; k++) { const el = this.spans[k]!; el.className = `ch ${k < len ? (typed[k] === s.expected[k] ? 'ok' : 'bad') : 'pending'}${el.dataset.nl ? ' nl' : ''}`; }
    this.lastLen = len;
    if (s.startT !== null) this.stage.classList.add('typing');
    this.scheduleCaret();
    this.hooks.onInput?.(s);
    if (s.finished && !this.fired) { this.fired = true; this.stage.classList.add('done'); sound.finished(); this.hooks.onFinish(s); }
  }

  private scheduleCaret(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      const idx = this._session?.length ?? 0;
      const target = this.spans[idx] ?? this.spans[this.spans.length - 1];
      if (!target) return;
      const atEnd = idx >= this.spans.length;
      // In right-to-left text the next character sits to the LEFT of the previous one, so the caret rides the right edge.
      const x = this.rtl ? target.offsetLeft + (atEnd ? 0 : target.offsetWidth) - 3 : target.offsetLeft + (atEnd ? target.offsetWidth : 0);
      this.caret.style.transform = `translate(${x}px, ${target.offsetTop}px)`;
      this.caret.style.height = `${target.offsetHeight}px`;
      if (this.stage.classList.contains('scroll')) this.textEl.scrollTop = Math.max(0, target.offsetTop - target.offsetHeight);
    });
  }
}
