import { alignTexts, summarizeAlignment } from '../input/classifier.ts';
import type { Layout } from '../input/layouts.ts';
import type { TypingSession } from '../input/session.ts';
import { SAMPLES } from '../data/samples.ts';
import { CODE_LANGS, type CodeLang } from '../data/corpus.ts';
import { LANGUAGES, languageById } from '../data/languages.ts';
import type { ErrorKind, Metrics } from '../core/types.ts';
import { normText } from '../generator/generate.ts';
import { extractText, nextPassage } from '../library/import.ts';
import { addDoc, advanceDoc, removeDoc, type LibDoc } from '../library/store.ts';
import { DEFAULT_MODE, MODES, TIMED_OPTIONS, WORD_COUNTS, buildMode, type ModeConfig, type ModeId, type ModeSpec } from '../modes/modes.ts';
import type { LearnerModel } from '../model/learner.ts';
import type { GuideSettings } from '../storage/settings.ts';
import { AnalysisView } from './analysisView.ts';
import { btn, h } from './dom.ts';
import { KeyboardGuide } from './keyboardGuide.ts';
import { TypingPad } from './typingPad.ts';

const ERROR_LABEL: Record<ErrorKind, string> = {
  'adjacent-slip': 'Adjacent-key slips', 'same-finger': 'Same-finger confusion', 'wrong-hand': 'Wrong-hand keys',
  'double-letter': 'Double-letter slips', 'shift-case': 'Capitalization / Shift', 'punct-number': 'Punctuation & number row',
  'layout-confusion': 'Layout confusion', substitution: 'Other substitutions',
};

/** What the richer Practice screen needs from the app. Without it the view behaves like the original simple one. */
export interface PracticeExtra {
  getModel: () => LearnerModel;
  getRecent: () => string[];
  getGuide: () => GuideSettings;
  getLibrary: () => Promise<LibDoc[]>;
  saveLibrary: (d: LibDoc[]) => Promise<void>;
  toast: (m: string) => void;
}
const TEXT_MODES = new Set<ModeId>(['free', 'timed', 'words', 'quote', 'zen']);

export class TypingView {
  private sampleIdx = -1;
  private hudTimer = 0;
  private pad: TypingPad;
  private guide: KeyboardGuide | null = null;
  private analysis: AnalysisView;
  private cfg: ModeConfig = { ...DEFAULT_MODE };
  private spec: ModeSpec | null = null;
  private docs: LibDoc[] = [];
  private selectedDoc: string | null = null;
  private pendingPos: number | null = null;
  private current = { text: '', layout: null as Layout | null };
  private readonly results = h('div', 'results hidden');
  private readonly analysisHost = h('div');
  private readonly bar = h('div', 'modebar');
  private readonly msg = h('p', 'note');
  private readonly padHost = h('div');
  private readonly hud = { wpm: h('b', '', '0'), acc: h('b', '', '100%'), err: h('b', '0'), time: h('b', '0') };
  private readonly hudBox = h('div', 'hud');
  private readonly timeCell = h('div', 'hudcell');
  private readonly errorMode = h('select');
  private readonly backspace = h('select');
  private onFinished: (s: TypingSession) => Promise<HTMLElement | null>;
  private getLayout: () => Layout;
  private extra: PracticeExtra | undefined;

  constructor(root: HTMLElement, onFinished: (s: TypingSession) => Promise<HTMLElement | null>, getLayout: () => Layout, extra?: PracticeExtra) {
    this.onFinished = onFinished; this.getLayout = getLayout; this.extra = extra;
    const head = h('header', 'top');
    const mk = (label: string, sel: HTMLSelectElement, opts: [string, string][]) => {
      opts.forEach(([v, t]) => { const o = h('option', '', t); o.value = v; sel.append(o); });
      const l = h('label', 'ctl'); l.append(h('span', '', label), sel); return l;
    };
    const ctl = h('div', 'controls');
    ctl.append(
      mk('On error', this.errorMode, [['continue', 'Continue'], ['stop', 'Stop until correct']]),
      mk('Backspace', this.backspace, [['allow', 'Allowed'], ['block', 'Blocked']]),
      btn('New text (Tab)', () => this.newTest()),
    );
    head.append(h('h2', 'viewtitle', 'Practice'), ctl);

    const cell = (label: string, el: HTMLElement, c = h('div', 'hudcell')) => { c.append(el, h('small', '', label)); return c; };
    this.timeCell.hidden = true;
    this.hudBox.append(cell('WPM', this.hud.wpm), cell('accuracy', this.hud.acc), cell('errors', this.hud.err), cell('seconds left', this.hud.time, this.timeCell));

    this.pad = new TypingPad(this.padHost, { onFinish: () => this.finish(), onRestartKey: () => this.newTest(), onInput: (s) => this.guide?.update(s.expected[s.length] ?? null) }, 'Start typing to begin. Esc / Tab = new text.');
    this.analysis = new AnalysisView(this.analysisHost);
    root.append(head);
    if (extra) {
      root.append(this.bar, this.msg);
      this.msg.hidden = true;
      void extra.getLibrary().then((d) => { this.docs = d; this.selectedDoc ??= d[0]?.id ?? null; this.renderBar(); });
    }
    root.append(this.hudBox, this.padHost);
    if (extra) { const gh = h('div'); this.guide = new KeyboardGuide(gh, extra.getGuide()); root.append(gh); }
    root.append(this.results, this.analysisHost);
    this.errorMode.addEventListener('change', () => this.restartSame());
    this.backspace.addEventListener('change', () => this.restartSame());
    this.renderBar();
    this.newTest();
  }

  focus(): void { this.pad.focus(); }
  /** The layout or the mode may have changed (profile switch / placement). */
  reload(): void { this.restartSame(); }
  applyGuide(): void { if (this.extra) this.guide?.setVisible(this.extra.getGuide()); }

  /* ------------------------------ mode bar ------------------------------ */
  private setCfg(patch: Partial<ModeConfig>): void { this.cfg = { ...this.cfg, ...patch }; this.renderBar(); this.newTest(); }

  private renderBar(): void {
    const ex = this.extra;
    if (!ex) return;
    this.bar.replaceChildren();
    const chips = h('div', 'chips');
    for (const m of MODES) {
      const c = h('button', 'chipbtn', m.label); c.type = 'button'; c.title = m.blurb; c.setAttribute('aria-pressed', String(this.cfg.id === m.id));
      c.addEventListener('click', () => this.setCfg({ id: m.id }));
      chips.append(c);
    }
    this.bar.append(chips);
    const opts = h('div', 'modeopts');
    const group = (label: string, values: string[], on: (v: string) => boolean, pick: (v: string) => void, fmt: (v: string) => string = (v) => v) => {
      const g = h('div', 'chips'); g.append(h('span', 'field-label', label));
      for (const v of values) { const c = h('button', 'chipbtn', fmt(v)); c.type = 'button'; c.setAttribute('aria-pressed', String(on(v))); c.addEventListener('click', () => pick(v)); g.append(c); }
      opts.append(g);
    };
    if (TEXT_MODES.has(this.cfg.id)) {
      const sel = h('select'); sel.setAttribute('aria-label', 'Language');
      LANGUAGES.forEach((l) => { const o = h('option', '', l.id === 'en' ? 'English' : `${l.name} · ${l.native}`); o.value = l.id; o.selected = l.id === this.cfg.lang; sel.append(o); });
      sel.addEventListener('change', () => this.setCfg({ lang: sel.value }));
      const row = h('label', 'ctl'); row.append(h('span', '', 'Language'), sel); opts.append(row);
      const note = languageById(this.cfg.lang).note;
      if (note) opts.append(h('p', 'sub', note));
    }
    if (this.cfg.id === 'timed') group('Length', TIMED_OPTIONS.map(String), (v) => Number(v) === this.cfg.seconds, (v) => this.setCfg({ seconds: Number(v) }), (v) => (Number(v) >= 60 ? `${Number(v) / 60} min` : `${v} s`));
    if (this.cfg.id === 'words') group('Words', WORD_COUNTS.map(String), (v) => Number(v) === this.cfg.wordCount, (v) => this.setCfg({ wordCount: Number(v) }));
    if (this.cfg.id === 'code') {
      const sel = h('select'); sel.setAttribute('aria-label', 'Programming language');
      CODE_LANGS.forEach((l) => { const o = h('option', '', l); o.value = l; o.selected = l === this.cfg.codeLang; sel.append(o); });
      sel.addEventListener('change', () => this.setCfg({ codeLang: sel.value as CodeLang }));
      const row = h('label', 'ctl'); row.append(h('span', '', 'Language'), sel); opts.append(row);
    }
    if (this.cfg.id === 'numbers') group('Keys', ['top', 'pad'], (v) => (v === 'pad') === this.cfg.numpad, (v) => this.setCfg({ numpad: v === 'pad' }), (v) => (v === 'pad' ? 'Numeric keypad' : 'Top row'));
    if (this.cfg.id === 'numbers' && this.cfg.numpad) opts.append(h('p', 'sub', 'The keypad needs a keyboard that has one. Most Chromebooks do not; an external keypad works.'));
    if (this.cfg.id === 'custom') {
      const ta = h('textarea', 'custom'); ta.rows = 3; ta.value = this.cfg.customText; ta.placeholder = 'Paste any text here, or import a file.'; ta.setAttribute('aria-label', 'Your text');
      ta.addEventListener('change', () => { this.cfg = { ...this.cfg, customText: ta.value }; });
      const a = h('div', 'actions');
      a.append(btn('Type this text', () => { this.cfg = { ...this.cfg, customText: ta.value }; this.newTest(); }, 'btn primary'), this.importButton());
      opts.append(ta, a);
    }
    if (this.cfg.id === 'library') {
      const sel = h('select'); sel.setAttribute('aria-label', 'Document');
      this.docs.forEach((d) => { const o = h('option', '', `${d.title} · ${Math.round((d.pos / Math.max(1, d.text.length)) * 100)}% done`); o.value = d.id; o.selected = d.id === this.selectedDoc; sel.append(o); });
      if (!this.docs.length) sel.append(h('option', '', 'No documents yet'));
      sel.addEventListener('change', () => { this.selectedDoc = sel.value; this.newTest(); this.renderBar(); });
      const a = h('div', 'actions');
      a.append(this.importButton('Import a book or document'));
      if (this.docs.length) {
        a.append(btn('Start over', () => { if (!this.selectedDoc) return; this.docs = advanceDoc(this.docs, this.selectedDoc, 0); void ex.saveLibrary(this.docs); this.renderBar(); this.newTest(); }),
          btn('Remove', () => { if (!this.selectedDoc || !confirm('Remove this document from your library?')) return; this.docs = removeDoc(this.docs, this.selectedDoc); this.selectedDoc = this.docs[0]?.id ?? null; void ex.saveLibrary(this.docs); this.renderBar(); this.newTest(); }, 'btn danger'));
      }
      opts.append(sel, a, h('p', 'sub', 'Text, Markdown, HTML, EPUB and simple PDF files work. Everything stays on this device, and your place is saved.'));
    }
    this.bar.append(opts);
  }

  private importButton(label = 'Import a file'): HTMLElement {
    const wrap = h('span', 'filebtn');
    const input = h('input'); input.type = 'file'; input.accept = '.txt,.md,.markdown,.html,.htm,.epub,.pdf,text/plain'; input.hidden = true;
    input.addEventListener('change', () => { const f = input.files?.[0]; if (f) void this.importFile(f).finally(() => { input.value = ''; }); });
    wrap.append(input, btn(label, () => input.click()));
    return wrap;
  }

  /** Read a file into a custom text, or into the library when that mode is open. */
  async importFile(file: { name: string; arrayBuffer: () => Promise<ArrayBuffer> }): Promise<void> {
    const toast = this.extra?.toast ?? (() => {});
    try {
      const r = await extractText(file.name, new Uint8Array(await file.arrayBuffer()));
      if (this.cfg.id === 'library' && this.extra) {
        const res = addDoc(this.docs, r.title, r.text, Date.now());
        if (res.error) { toast(res.error); return; }
        this.docs = res.docs; this.selectedDoc = res.id ?? null;
        await this.extra.saveLibrary(this.docs);
        toast(`Added “${r.title}” to your library.`);
        this.renderBar(); this.newTest();
      } else {
        this.cfg = { ...this.cfg, id: 'custom', customText: r.text.slice(0, 2000) };
        toast(r.text.length > 2000 ? 'Imported the first 2,000 characters. Use the Library mode for whole books.' : `Imported “${r.title}”.`);
        this.renderBar(); this.newTest();
      }
    } catch (e) { toast(e instanceof Error ? e.message : 'Could not read that file.'); }
  }

  /* ------------------------------ running a text ------------------------------ */
  private newTest(): void {
    if (!this.extra) {
      this.sampleIdx = (this.sampleIdx + 1 + Math.floor(Math.random() * (SAMPLES.length - 1))) % SAMPLES.length;
      this.begin(SAMPLES[this.sampleIdx]!, this.getLayout(), null);
      return;
    }
    this.pendingPos = null;
    const spec = buildMode(this.cfg, {
      model: this.extra.getModel(), layout: this.getLayout(), rng: Math.random, avoid: new Set(this.extra.getRecent().map(normText)),
      libraryPassage: () => {
        const d = this.docs.find((x) => x.id === this.selectedDoc);
        const p = d ? nextPassage(d.text, d.pos) : null;
        if (p) this.pendingPos = p.next;
        return p?.passage ?? null;
      },
    });
    this.spec = spec;
    this.msg.hidden = !spec.error; this.msg.textContent = spec.error ?? '';
    this.padHost.hidden = !!spec.error; this.hudBox.hidden = !!spec.error;
    this.results.classList.add('hidden'); this.analysis.dispose(); this.analysisHost.replaceChildren();
    if (spec.error) return;
    this.begin(spec.text, spec.layout, spec);
  }
  private restartSame(): void { if (this.current.text) this.begin(this.current.text, this.current.layout ?? this.getLayout(), this.spec); else this.newTest(); }

  private begin(text: string, layout: Layout, spec: ModeSpec | null): void {
    window.clearInterval(this.hudTimer);
    this.current = { text, layout };
    this.pad.load(text, { errorMode: this.errorMode.value as 'continue' | 'stop', backspace: this.backspace.value as 'allow' | 'block', layout, rtl: spec?.rtl, scroll: spec?.scroll });
    this.results.classList.add('hidden'); this.analysis.dispose(); this.analysisHost.replaceChildren();
    this.timeCell.hidden = !spec?.timeLimitMs;
    this.hudBox.style.visibility = spec && !spec.showTimer ? 'hidden' : 'visible';
    this.guide?.setLayout(layout); this.guide?.update(text[0] ?? null); this.guide?.nextTip();
    this.updateHud();
    this.hudTimer = window.setInterval(() => this.updateHud(), 100);
    this.pad.focus();
  }

  private updateHud(): void {
    const s = this.pad.session;
    const limit = this.spec?.timeLimitMs ?? null;
    if (s.startT === null) { this.hud.wpm.textContent = '0'; this.hud.acc.textContent = '100%'; this.hud.err.textContent = '0'; this.hud.time.textContent = limit ? String(Math.round(limit / 1000)) : '0'; return; }
    const now = performance.now();
    const m = s.metrics(now);
    this.hud.wpm.textContent = String(Math.round(m.netWpm));
    this.hud.acc.textContent = `${Math.round(m.rawAccuracy * 100)}%`;
    this.hud.err.textContent = String(m.errors);
    if (limit) {
      const left = Math.max(0, limit - (now - s.startT));
      this.hud.time.textContent = String(Math.ceil(left / 1000));
      if (left <= 0 && !s.finished) this.pad.finishNow();            // the clock ran out
    }
  }

  private finish(): void {
    window.clearInterval(this.hudTimer);
    this.updateHud();
    const done = this.pad.session;
    if (this.cfg.id === 'library' && this.extra && this.selectedDoc && this.pendingPos !== null) {
      this.docs = advanceDoc(this.docs, this.selectedDoc, this.pendingPos);
      void this.extra.saveLibrary(this.docs);
    }
    this.renderResults(done, done.metrics());
    void this.onFinished(done).then((el) => {
      if (el && this.pad.session === done) this.results.insertBefore(el, this.results.querySelector('.actions'));
    }).catch(() => { /* learning must never break the typing view */ });
  }

  private renderResults(s: TypingSession, m: Metrics): void {
    const r = this.results;
    r.replaceChildren();
    r.classList.remove('hidden');
    r.append(h('h2', '', this.spec?.timeLimitMs ? `${this.spec.label}: result` : 'Session result'));
    const fmt = (v: number, d = 0) => v.toFixed(d);
    const cards: [string, string, string?][] = [
      ['Net WPM', fmt(m.netWpm, 1), 'Gross speed minus uncorrected errors'],
      ['Gross WPM', fmt(m.grossWpm, 1), 'Every keystroke counted'],
      ['Effective WPM', fmt(m.effectiveWpm, 1), 'Net WPM × raw accuracy²'],
      ['Raw accuracy', `${fmt(m.rawAccuracy * 100, 1)}%`, 'Includes mistakes you later fixed'],
      ['Net accuracy', `${fmt(m.netAccuracy * 100, 1)}%`, 'Final text only'],
      ['Consistency', `${m.consistency}`, `Timing CV ${fmt(m.consistencyCv, 2)}`],
      ['Rhythm', `${m.rhythm}`, 'Median/MAD steadiness of key gaps'],
      ['Burst', `${fmt(m.burstWpm, 0)} WPM`, 'Best clean 10-key window'],
      ['Errors / 100 keys', fmt(m.errorsPer100, 1)],
      ['Correction speed', m.correctionMs === null ? '—' : `${Math.round(m.correctionMs)} ms`, 'Error → fix'],
      ['Fatigue drift', m.fatigueDriftPct === null ? '—' : `${m.fatigueDriftPct > 0 ? '+' : ''}${fmt(m.fatigueDriftPct, 0)}%`, '2nd half vs 1st half speed'],
      ['Median key gap', m.medianLatencyMs === null ? '—' : `${Math.round(m.medianLatencyMs)} ms`],
    ];
    const grid = h('div', 'grid');
    for (const [label, value, sub] of cards) {
      const c = h('div', 'card');
      c.append(h('small', '', label), h('strong', '', value));
      if (sub) c.append(h('em', '', sub));
      grid.append(c);
    }
    r.append(grid);

    const counts = new Map<ErrorKind, number>();
    for (const k of s.keystrokes) if (k.errorKind) counts.set(k.errorKind, (counts.get(k.errorKind) ?? 0) + 1);
    const al = summarizeAlignment(alignTexts(s.expected, s.typed));
    r.append(h('h3', '', 'Error types'));
    const ul = h('ul', 'errs');
    if (!counts.size) ul.append(h('li', '', 'No errors. Clean run.'));
    [...counts].sort((a, b) => b[1] - a[1]).forEach(([k, n]) => ul.append(h('li', '', `${ERROR_LABEL[k]}: ${n}`)));
    if (al.transposition || al.omission || al.insertion) ul.append(h('li', 'sub', `In the final text: ${al.transposition} transposition(s), ${al.omission} omission(s), ${al.insertion} insertion(s)`));
    r.append(ul);

    const actions = h('div', 'actions');
    actions.append(
      btn('Next text (Tab)', () => this.newTest(), 'btn primary'),
      btn('Analyze this run', () => { this.analysis.render({ t: Date.now(), scenario: 'practice', expected: s.expected, typed: s.typed, metrics: m, keystrokes: s.keystrokes }, this.current.layout ?? this.getLayout()); this.analysisHost.scrollIntoView?.(); }),
      btn('Export raw keystrokes (JSON)', () => this.exportJson(s)),
    );
    r.append(actions);
  }

  private exportJson(s: TypingSession): void {
    const blob = new Blob([JSON.stringify({ expected: s.expected, typed: s.typed, metrics: s.metrics(), keystrokes: s.keystrokes }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `typeforge-session-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
