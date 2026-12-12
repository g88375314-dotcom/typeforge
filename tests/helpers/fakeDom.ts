/** A very small DOM, just enough to drive TypeForge's views in Node (no browser available in CI here). */
type Listener = (e: Record<string, unknown>) => void;
export class FakeText { data: string; constructor(data: string) { this.data = data; } get textContent() { return this.data; } }

export class FakeEl {
  children: (FakeEl | FakeText)[] = [];
  attrs = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  value = ''; checked = false; hidden = false; disabled = false; id = ''; htmlFor = ''; type = '';
  min = ''; max = ''; rows = 0; placeholder = ''; accept = ''; href = ''; download = ''; src = ''; alt = ''; width = 0; height = 0;
  offsetLeft = 0; offsetTop = 0; offsetWidth = 10; offsetHeight = 20;
  parent: FakeEl | null = null;
  private _class = new Set<string>();
  innerHTML = '';
  tag: string;
  constructor(tag: string) { this.tag = tag; }

  get className() { return [...this._class].join(' '); }
  set className(v: string) { this._class = new Set(v.split(/\s+/).filter(Boolean)); }
  get classList() { const c = this._class; return { add: (...a: string[]) => a.forEach((x) => c.add(x)), remove: (...a: string[]) => a.forEach((x) => c.delete(x)), contains: (x: string) => c.has(x), toggle: (x: string, f?: boolean) => { const on = f ?? !c.has(x); on ? c.add(x) : c.delete(x); return on; } }; }
  get textContent(): string { return this.children.map((c) => c.textContent).join(''); }
  set textContent(v: string) { this.children = v ? [new FakeText(v)] : []; }
  get parentElement() { return this.parent; }

  private adopt(n: unknown): FakeEl | FakeText { if (typeof n === 'string') return new FakeText(n); const e = n as FakeEl | FakeText; if (e instanceof FakeEl) { e.parent?.removeChild(e); e.parent = this; } return e; }
  append(...nodes: unknown[]) { for (const n of nodes) this.children.push(this.adopt(n)); }
  appendChild(n: unknown) { this.append(n); return n; }
  replaceChildren(...nodes: unknown[]) { this.children = []; this.append(...nodes); }
  insertBefore(n: unknown, ref: unknown) { const i = ref ? this.children.indexOf(ref as FakeEl) : -1; const a = this.adopt(n); if (i < 0) this.children.push(a); else this.children.splice(i, 0, a); return n; }
  removeChild(c: FakeEl | FakeText) { this.children = this.children.filter((x) => x !== c); }
  remove() { this.parent?.removeChild(this); this.parent = null; }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); if (k === 'class') this.className = v; }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  addEventListener(t: string, fn: Listener) { (this.listeners.get(t) ?? this.listeners.set(t, []).get(t)!).push(fn); }
  removeEventListener(t: string, fn: Listener) { this.listeners.set(t, (this.listeners.get(t) ?? []).filter((f) => f !== fn)); }
  dispatch(t: string, e: Record<string, unknown> = {}) { const ev = { type: t, target: this, preventDefault() {}, stopPropagation() {}, ...e }; for (const f of this.listeners.get(t) ?? []) f(ev); }
  click() { this.dispatch('click'); }
  focus() { this.dispatch('focus'); } blur() { this.dispatch('blur'); }
  scrollIntoView() {} contains(n: unknown): boolean { return n === this || this.children.some((c) => c instanceof FakeEl && c.contains(n)); }

  all(): FakeEl[] { return this.children.flatMap((c) => (c instanceof FakeEl ? [c, ...c.all()] : [])); }
  matches(sel: string) { return sel.startsWith('.') ? this._class.has(sel.slice(1)) : sel.startsWith('#') ? this.id === sel.slice(1) : this.tag === sel; }
  querySelector(sel: string) { return this.all().find((e) => e.matches(sel)) ?? null; }
  querySelectorAll(sel: string) { return this.all().filter((e) => e.matches(sel)); }
  /** Test helper: the deepest descendant (or self) whose text contains `text`, optionally of a given tag. */
  byText(text: string, tag?: string): FakeEl | undefined { const c = [this, ...this.all()].filter((e) => (!tag || e.tag === tag) && e.textContent.includes(text)); return c[c.length - 1]; }
}

export function installFakeDom() {
  const g = globalThis as Record<string, unknown>;
  const doc = {
    createElement: (t: string) => {
      const e = new FakeEl(t);
      if (t === 'canvas') {
        const texts: string[] = ((g.__canvasTexts as string[] | undefined) ?? (g.__canvasTexts = [])) as string[];
        const ctx = { fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '', globalAlpha: 1, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, arc() {}, closePath() {}, fill() {}, stroke() {}, fillText(x: string) { texts.push(x); }, createLinearGradient: () => ({ addColorStop() {} }) };
        Object.assign(e, { getContext: () => ctx, toBlob: (cb: (b: Blob) => void) => cb(new Blob(['png'])) });
      }
      return e;
    },
    createElementNS: (_ns: string, t: string) => new FakeEl(t),
    createTextNode: (s: string) => new FakeText(s),
    getElementById: () => null,
    documentElement: new FakeEl('html'),
    addEventListener() {}, body: new FakeEl('body'),
  };
  // Timers must not keep Node alive (the app's HUD refresh interval never stops on its own, as in a real page).
  const un = <T>(t: T): T => { (t as { unref?: () => void }).unref?.(); return t; };
  const win = {
    addEventListener() {}, removeEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: false }),
    setTimeout: (f: () => void, ms?: number) => un(setTimeout(f, ms)), clearTimeout: (t: never) => clearTimeout(t),
    setInterval: (f: () => void, ms?: number) => un(setInterval(f, ms)), clearInterval: (t: never) => clearInterval(t),
  };
  g.document = doc; g.window = win;
  g.requestAnimationFrame = (f: () => void) => un(setTimeout(f, 0));
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.matchMedia = () => ({ matches: false });
  g.URL = Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
  g.Blob = Blob;
  return { doc, win };
}

/** Dispatch a typing session into a TypingPad's hidden textarea. */
export function typeInto(host: FakeEl, text: string, opts: { gapMs?: number; start?: number; wrongAt?: number[]; jitter?: number } = {}) {
  const sink = host.querySelector('.sink');
  if (!sink) throw new Error('no typing surface found');
  let t = opts.start ?? 5000;
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const jit = opts.jitter ?? 0.35;
  [...text].forEach((ch, i) => {
    const typed = opts.wrongAt?.includes(i) ? (ch === 'q' ? 'w' : 'q') : ch;
    const code = typed === ' ' ? 'Space' : /[a-z]/i.test(typed) ? `Key${typed.toUpperCase()}` : 'Digit1';
    sink.dispatch('keydown', { key: typed, code, timeStamp: t, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, repeat: false, isTrusted: true, isComposing: false, keyCode: 65 });
    sink.dispatch('keyup', { key: typed, code, timeStamp: t + 60, isTrusted: true });
    t += (opts.gapMs ?? 180) * (1 + jit * (rnd() * 2 - 1));
  });
}
