import { detectFromLayoutMap, detectLayout, type Detection, type KeyPair } from '../input/layoutDetect.ts';
import { layoutById, layoutOptions } from '../input/layouts.ts';
import type { TypingSession } from '../input/session.ts';
import type { LearnerModel } from '../model/learner.ts';
import { PlacementEngine } from '../placement/engine.ts';
import type { PlacementReport } from '../placement/report.ts';
import type { PlacementRecord, Profile, ProfileService } from '../storage/profiles.ts';
import { btn, h } from './dom.ts';
import { renderKeyboardHeat } from './heatmap.ts';
import { TypingPad } from './typingPad.ts';

export interface PlacementCtx {
  svc: ProfileService;
  getProfile: () => Profile;
  getModel: () => LearnerModel;
  getLayoutId: () => string;
  setLayoutId: (id: string) => Promise<void>;
  getRecord: () => PlacementRecord | null;
  setRecord: (r: PlacementRecord) => void;
  goPractice: () => void;
}

const DETECT_TEXT = 'crazy lazy zebras quietly analyze my zany yellow quizzes';
const SCRIPT_NOTE: Record<string, string> = {
  arabic: 'Arabic', urdu: 'Urdu', devanagari: 'Hindi (Devanagari)', other: 'a non-Latin',
};
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

export class PlacementView {
  private pad: TypingPad | null = null;
  private timer = 0;
  private host: HTMLElement;
  private ctx: PlacementCtx;
  constructor(host: HTMLElement, ctx: PlacementCtx) { this.host = host; this.ctx = ctx; }

  /** Shows the saved report if there is one, otherwise the intro. */
  show(): void {
    const rec = this.ctx.getRecord();
    if (rec) this.renderReport(rec.report); else this.showIntro();
  }

  private clear(): void {
    window.clearTimeout(this.timer);
    this.pad?.destroy();
    this.pad = null;
    this.host.replaceChildren();
  }

  /* ------------------------------------------------------------------ intro + layout detection */

  showIntro(message?: string): void {
    this.clear();
    const box = h('section', 'panel');
    box.append(h('h2', '', 'Placement test'));
    if (message) box.append(h('p', 'note', message));
    box.append(h('p', '', 'A short adaptive test (about 6 to 10 minutes). It starts with the home row and works up to sentences, and after every line it picks the next one that will teach it the most about you. It can end early once it is confident. You can skip any stage, stop at any time, and retake it whenever you like.'));

    // Layout
    box.append(h('h3', '', '1. Your keyboard'));
    const status = h('p', 'detect', 'Checking your keyboard…');
    status.setAttribute('role', 'status');
    const sel = h('select'); sel.setAttribute('aria-label', 'Keyboard layout');
    layoutOptions().forEach((o) => { const op = h('option', '', o.name); op.value = o.id; sel.append(op); });
    sel.value = this.ctx.getLayoutId();
    sel.addEventListener('change', () => { void this.ctx.setLayoutId(sel.value); });
    const padHost = h('div', 'detectpad');
    const row = h('label', 'ctl'); row.append(h('span', '', 'Layout'), sel);
    box.append(status, row, padHost);

    const apply = (d: Detection, how: string) => {
      const phys = d.physical === 'iso' ? ' ISO-style keyboard.' : d.physical === 'jis' ? ' JIS-style keyboard.' : '';
      if (d.layoutId) {
        sel.value = d.layoutId; void this.ctx.setLayoutId(d.layoutId);
        status.textContent = `Detected ${layoutById(d.layoutId).name} ${how} (${Math.round(d.confidence * 100)}% sure).${phys} Please confirm or change it below.`;
      } else {
        status.textContent = `Your keyboard types ${SCRIPT_NOTE[d.script] ?? 'a non-Latin'} script. The placement test uses English text, so switch your keyboard input to English (US) for now. Native-script courses (Urdu, Arabic, Hindi) arrive in a later stage.`;
      }
    };
    const nav = navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> } };
    const typed = () => {
      status.textContent = 'To detect your layout, type the sentence below (any keyboard works). Skip it if you already know your layout.';
      const pairs: KeyPair[] = [];
      const pad = new TypingPad(padHost, {
        onKeyPair: (code, key) => pairs.push({ code, key }),
        onFinish: () => apply(detectLayout(pairs), 'from your typing'),
        onRestartKey: () => pad.load(DETECT_TEXT, { errorMode: 'continue', backspace: 'allow', layout: layoutById('qwerty') }),
      });
      pad.load(DETECT_TEXT, { errorMode: 'continue', backspace: 'allow', layout: layoutById('qwerty') });
      this.pad = pad;
    };
    if (nav.keyboard?.getLayoutMap) {
      nav.keyboard.getLayoutMap().then((m) => { if (m.size) apply(detectFromLayoutMap(m), 'by your browser'); else typed(); }).catch(typed);
    } else typed();

    // Options
    box.append(h('h3', '', '2. Options'));
    const codeBox = h('input'); codeBox.type = 'checkbox';
    const codeLbl = h('label', 'chk'); codeLbl.append(codeBox, document.createTextNode(' Include a code-typing stage (optional)'));
    const custom = h('textarea', 'custom'); custom.rows = 3; custom.placeholder = 'Optional: paste a few sentences from your own field (medical, legal, programming…) to include in the test.';
    custom.setAttribute('aria-label', 'Your own practice text');
    box.append(codeLbl, custom);

    const actions = h('div', 'actions');
    actions.append(
      btn('Start the test', () => this.run({ includeCode: codeBox.checked, customText: custom.value }), 'btn primary'),
      btn('Skip for now', () => this.ctx.goPractice()),
    );
    box.append(actions);
    this.host.append(box);
  }

  /* ------------------------------------------------------------------ the test */

  private run(opts: { includeCode: boolean; customText: string }): void {
    this.clear();
    const model = this.ctx.getModel();
    const layout = layoutById(this.ctx.getLayoutId());
    const engine = new PlacementEngine(model, { layout, includeCode: opts.includeCode, customText: opts.customText });

    const box = h('section', 'panel');
    const stageLbl = h('h2', 'stagelabel');
    const eta = h('p', 'sub');
    const bar = h('div', 'bar'); const fill = h('div', 'fill'); bar.append(fill);
    bar.setAttribute('role', 'progressbar');
    const instr = h('p', 'instr');
    const padHost = h('div');
    const last = h('p', 'sub lastres', '');
    last.setAttribute('role', 'status');
    const actions = h('div', 'actions');
    box.append(stageLbl, bar, eta, instr, padHost, last, actions);
    this.host.append(box);

    const padOpts = { errorMode: 'continue' as const, backspace: 'allow' as const, layout };
    const load = () => {
      const it = engine.current();
      if (!it) return;
      const p = engine.progress();
      stageLbl.textContent = `Stage ${p.stageNumber} of ${p.stageCount} · ${it.stageName}`;
      const total = p.itemsDone + p.itemsLeftEstimate;
      const frac = total ? Math.min(1, p.itemsDone / total) : 0;
      fill.style.width = `${Math.round(frac * 100)}%`;
      bar.setAttribute('aria-valuenow', String(Math.round(frac * 100)));
      eta.textContent = p.itemsDone ? `About ${Math.max(1, Math.ceil(p.secondsLeftEstimate / 60))} min left` : 'About 6–10 minutes in total';
      instr.textContent = it.instruction;
      pad.load(it.text, padOpts);
      pad.focus();
    };
    const finish = async () => {
      if (!engine.results.length) { this.showIntro('Nothing was recorded, so no report was made.'); return; }
      const report = engine.report();
      const rec: PlacementRecord = { t: Date.now(), report };
      await this.ctx.svc.saveModel(this.ctx.getProfile().id, model);
      await this.ctx.svc.savePlacement(this.ctx.getProfile().id, rec);
      this.ctx.setRecord(rec);
      this.renderReport(report);
    };
    const onDone = (s: TypingSession) => {
      const step = engine.submit(s);
      if (!step.accepted) { last.textContent = step.reason ?? 'That line was not counted.'; this.timer = window.setTimeout(load, 900); return; }
      void this.ctx.svc.saveModel(this.ctx.getProfile().id, model);
      const m = step.metrics!;
      last.textContent = `Last line: ${Math.round(m.netWpm)} WPM · ${Math.round(m.rawAccuracy * 100)}% accurate${step.stageEnded ? ` · ${step.stageEnded}` : ''}`;
      if (step.done) { void finish(); return; }
      this.timer = window.setTimeout(load, 500);
    };
    const pad = new TypingPad(padHost, { onFinish: onDone, onRestartKey: load }, 'Tab / Esc restarts this line.');
    this.pad = pad;
    actions.append(
      btn('Skip this stage', () => { engine.skipStage(); if (engine.done) void finish(); else load(); }),
      btn('Stop and see my report', () => { engine.stopNow(); void finish(); }),
    );
    load();
  }

  /* ------------------------------------------------------------------ report */

  private renderReport(r: PlacementReport): void {
    this.clear();
    const box = h('section', 'panel report');
    box.append(h('h2', '', 'Your placement report'));
    box.append(h('p', 'sub', `${new Date(r.t).toLocaleString()} · ${r.itemsDone} lines · ${Math.max(1, Math.round(r.secondsSpent / 60))} min · ${layoutById(r.layoutId).name}`));

    const grid = h('div', 'grid');
    const card = (label: string, value: string, sub?: string) => { const c = h('div', 'card'); c.append(h('small', '', label), h('strong', '', value)); if (sub) c.append(h('em', '', sub)); grid.append(c); };
    card('Starting rating', String(r.rating), `${r.tier} · provisional, the full rating arrives in Stage 5`);
    card('Effective WPM', r.wpm.effective.toFixed(1), 'Speed penalised by errors');
    card('Net WPM', r.wpm.net.toFixed(1), `Gross ${r.wpm.gross.toFixed(1)}`);
    card('Burst', `${r.wpm.burst.toFixed(0)} WPM`, 'Short max-speed run');
    card('Accuracy', pct(r.accuracy.raw), r.accuracy.slowPass === null ? undefined : `Slow pass ${pct(r.accuracy.slowPass)}`);
    card('Consistency', `${r.consistency}/100`, `Rhythm ${r.rhythm}/100`);
    box.append(grid);

    box.append(h('h3', '', 'Keyboard heat map'), renderKeyboardHeat(r.keys));

    box.append(h('h3', '', 'Fingers'));
    const ft = h('div', 'fingers');
    for (const f of r.fingers) {
      const row = h('div', 'frow');
      const track = h('div', 'ftrack'); const fill = h('div', `ffill ${f.rel === null ? 'hk-unknown' : f.rel > 1.25 ? 'hk-weak' : f.rel > 1.1 ? 'hk-ok' : 'hk-good'}`);
      fill.style.width = f.rel === null ? '0%' : `${Math.min(100, Math.round(f.rel * 50))}%`;
      track.append(fill);
      row.append(h('span', 'fname', f.name), track, h('span', 'fnum', f.ms === null ? 'not enough data' : `${f.ms} ms · ${pct(f.errRate ?? 0)} errors · ${f.n} presses`));
      ft.append(row);
    }
    box.append(ft);

    if (r.strengths.length) { box.append(h('h3', '', 'Strengths')); const ul = h('ul'); r.strengths.forEach((s) => ul.append(h('li', '', s))); box.append(ul); }

    box.append(h('h3', '', 'Weakest spots (ranked by time they cost you)'));
    if (!r.weakest.length) box.append(h('p', '', 'No clear weak spots yet, which is a good sign. They will sharpen as you practise.'));
    const wl = h('ul', 'weak');
    for (const w of r.weakest) {
      const li = h('li'); const d = h('details');
      d.append(h('summary', '', `${w.title}: about ${w.msLostPer1000} ms lost per 1000 characters`), h('p', 'whyhead', 'Why this one?'));
      const inner = h('ul', 'why'); w.why.forEach((l) => inner.append(h('li', '', l))); d.append(inner); li.append(d); wl.append(li);
    }
    box.append(wl);

    if (r.patterns.length) {
      box.append(h('h3', '', 'Patterns spotted'));
      const ul = h('ul', 'pat');
      r.patterns.forEach((p) => { const li = h('li'); li.append(h('b', '', p.name), h('span', '', ` — ${p.detail}`)); ul.append(li); });
      box.append(ul);
    }

    box.append(h('h3', '', 'Your course plan (preview)'));
    box.append(h('p', 'sub', `About ${r.plan.totalMinutes} minutes for a first pass, roughly ${r.plan.days} day${r.plan.days === 1 ? '' : 's'} at ${r.plan.dailyMinutes} min/day. ${r.plan.note}`));
    const pl = h('ol', 'plan');
    for (const b of r.plan.blocks) {
      const li = h('li'); li.append(h('b', '', `${b.title} `), h('span', 'sub', `(${b.minutes} min)`));
      if (b.why.length) { const ul = h('ul', 'why'); b.why.forEach((w) => ul.append(h('li', '', w))); li.append(ul); }
      pl.append(li);
    }
    box.append(pl);

    if (r.skipped.length) box.append(h('p', 'sub', `Skipped: ${r.skipped.map((s) => `${s.name} (${s.reason.toLowerCase()})`).join('; ')}.`));
    const actions = h('div', 'actions');
    actions.append(btn('Start practising', () => this.ctx.goPractice(), 'btn primary'), btn('Retake the test', () => this.showIntro()));
    box.append(actions);
    this.host.append(box);
  }
}
