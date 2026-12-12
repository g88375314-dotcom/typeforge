import { sound } from '../audio/engine.ts';
import { DifficultyController } from '../curriculum/difficulty.ts';
import { LESSONS, type LessonType } from '../curriculum/lessons.ts';
import { FOCUS_GROUPS, PHASE_LABEL, SessionRunner, type Exercise, type PlanPrefs } from '../curriculum/planner.ts';
import type { Layout } from '../input/layouts.ts';
import type { TypingSession } from '../input/session.ts';
import type { LearnerModel } from '../model/learner.ts';
import { isMastered } from '../model/bkt.ts';
import type { RankSummary } from '../ranking/engine.ts';
import type { Profile, ProfileService } from '../storage/profiles.ts';
import { sanitizePrefs } from '../storage/settings.ts';
import { btn, h } from './dom.ts';
import type { GuideSettings } from '../storage/settings.ts';
import { KeyboardGuide } from './keyboardGuide.ts';
import { TypingPad } from './typingPad.ts';

export interface TodayCtx {
  svc: ProfileService;
  getProfile: () => Profile;
  getModel: () => LearnerModel;
  getLayout: () => Layout;
  getPrefs: () => PlanPrefs;
  setPrefs: (p: PlanPrefs) => Promise<void>;
  getCustom: () => string;
  setCustom: (t: string) => Promise<void>;
  hasPlacement: () => boolean;
  goPlacement: () => void;
  goCourse: () => void;
  toast: (m: string) => void;
  getGuide: () => GuideSettings;
  getSummary: () => RankSummary;
  getRecent: () => string[];
  addRecent: (text: string) => void;
  onSession: (s: TypingSession, ex: Exercise) => void;
}

const FREE_LESSONS: LessonType[] = ['finger-position', 'accuracy', 'speed', 'rhythm', 'burst', 'bigram', 'trigram', 'wordlist', 'sentences', 'paragraph', 'error-correction', 'numbers', 'symbols', 'code', 'blind', 'zen'];

export class TodayView {
  private timers: number[] = [];
  private pad: TypingPad | null = null;
  private inSession = false;
  private host: HTMLElement;
  private ctx: TodayCtx;

  constructor(host: HTMLElement, ctx: TodayCtx) { this.host = host; this.ctx = ctx; }

  /** Called when the tab becomes visible. A running session is left untouched. */
  enter(): void { if (!this.inSession) this.show(); else this.pad?.focus(); }
  /** Called when the tab is hidden. */
  leave(): void { sound.stopMetronome(); }
  /** Profile switched or data deleted: drop any session. */
  reset(): void { this.endSession(); this.show(); }

  private clearTimers(): void { this.timers.forEach((t) => { window.clearInterval(t); window.clearTimeout(t); }); this.timers = []; }
  private endSession(): void { this.clearTimers(); sound.stopMetronome(); this.pad?.destroy(); this.pad = null; this.inSession = false; }
  private runner(): SessionRunner { return new SessionRunner(this.ctx.getModel(), this.ctx.getPrefs(), { layout: this.ctx.getLayout(), customText: this.ctx.getCustom() || undefined, recent: this.ctx.getRecent() }); }

  /* ------------------------------------------------------------------ plan screen */
  show(): void {
    this.endSession();
    this.host.replaceChildren();
    const model = this.ctx.getModel();
    const prefs = this.ctx.getPrefs();

    const hero = h('section', 'hero');
    hero.append(h('h1', '', `Today, ${this.ctx.getProfile().name}`));
    const mastered = [...model.items.values()].filter((i) => i.cat === 'key' && isMastered(i.pL)).length;
    const stats = h('div', 'statrow');
    const stat = (v: string, l: string) => { const s = h('div', 'stat'); s.append(h('b', '', v), h('span', '', l)); stats.append(s); };
    const rk = this.ctx.getSummary();
    stat(rk.initialised ? rk.levelName : 'Unranked', rk.initialised ? `rating ${rk.rating}` : 'take the placement test');
    stat(`${rk.streak} day${rk.streak === 1 ? '' : 's'}`, 'practice streak');
    stat(model.sessions ? `${Math.round(12000 / model.baselineMs())}` : '—', 'WPM at your steady pace');
    stat(String(mastered), 'keys mastered');
    stat(String(model.due().length), 'skills due for review');
    hero.append(stats);
    if (!this.ctx.hasPlacement()) {
      const b = h('div', 'banner');
      b.append(h('span', '', 'Take the 6–10 minute placement test so the plan starts from your real level. '), btn('Take the test', () => this.ctx.goPlacement()));
      hero.append(b);
    }
    this.host.append(hero);

    const plan = h('section', 'card');
    plan.append(h('h2', '', "Today's plan"), h('p', 'sub', `${prefs.dailyMinutes} minutes · rewritten after every exercise from your latest results`));
    const list = h('ol', 'plan-list');
    for (const b of this.runner().planPreview()) {
      const li = h('li', 'plan-item');
      li.append(h('span', 'chip', `${b.minutes} min`));
      const body = h('div');
      body.append(h('h4', '', b.title), h('span', 'phase-tag', PHASE_LABEL[b.phase]));
      if (b.why.length) { const d = h('details'); d.append(h('summary', '', 'Why?')); const u = h('ul', 'why'); b.why.forEach((w) => u.append(h('li', '', w))); d.append(u); body.append(d); }
      li.append(body); list.append(li);
    }
    plan.append(list, btn('Start session', () => this.startSession(), 'btn primary big'));
    this.host.append(plan);

    this.host.append(this.settingsCard(prefs));
    this.host.append(this.libraryCard());
  }

  private settingsCard(prefs: PlanPrefs): HTMLElement {
    const card = h('section', 'card');
    card.append(h('h2', '', 'Your plan settings'));
    const save = (p: PlanPrefs) => { void this.ctx.setPrefs(sanitizePrefs(p)).then(() => this.show()); };

    const row1 = h('div', 'row');
    const mins = h('select'); mins.setAttribute('aria-label', 'Daily practice time');
    [5, 10, 15, 20, 30, 45, 60].forEach((m) => { const o = h('option', '', `${m} minutes a day`); o.value = String(m); o.selected = m === prefs.dailyMinutes; mins.append(o); });
    if (![5, 10, 15, 20, 30, 45, 60].includes(prefs.dailyMinutes)) { const o = h('option', '', `${prefs.dailyMinutes} minutes a day`); o.value = String(prefs.dailyMinutes); o.selected = true; mins.append(o); }
    mins.addEventListener('change', () => save({ ...prefs, dailyMinutes: Number(mins.value) }));
    row1.append(h('label', 'field-label', 'Daily time'), mins);
    card.append(row1);

    const row2 = h('div', 'row');
    const goalOn = h('input'); goalOn.type = 'checkbox'; goalOn.checked = !!prefs.goal; goalOn.id = 'goalOn';
    const wpm = h('input'); wpm.type = 'number'; wpm.min = '5'; wpm.max = '300'; wpm.value = String(prefs.goal?.wpm ?? 60); wpm.setAttribute('aria-label', 'Goal WPM'); wpm.disabled = !prefs.goal;
    const acc = h('input'); acc.type = 'number'; acc.min = '50'; acc.max = '100'; acc.value = String(Math.round((prefs.goal?.accuracy ?? 0.97) * 100)); acc.setAttribute('aria-label', 'Goal accuracy percent'); acc.disabled = !prefs.goal;
    const lbl = h('label', 'field-label'); lbl.htmlFor = 'goalOn'; lbl.textContent = 'Goal';
    const apply = () => save({ ...prefs, goal: goalOn.checked ? { wpm: Number(wpm.value) || 60, accuracy: (Number(acc.value) || 97) / 100 } : null });
    goalOn.addEventListener('change', apply); wpm.addEventListener('change', apply); acc.addEventListener('change', apply);
    row2.append(lbl, goalOn, document.createTextNode(' reach '), wpm, document.createTextNode(' WPM at '), acc, document.createTextNode('% accuracy'));
    card.append(row2);

    const row3 = h('div', 'row wrap');
    row3.append(h('span', 'field-label', 'Focus areas'));
    const chips = h('div', 'chips');
    for (const [id, g] of Object.entries(FOCUS_GROUPS)) {
      const on = prefs.focus.includes(id);
      const c = h('button', 'chipbtn', g.label); c.type = 'button'; c.setAttribute('aria-pressed', String(on));
      c.addEventListener('click', () => save({ ...prefs, focus: on ? prefs.focus.filter((f) => f !== id) : [...prefs.focus, id] }));
      chips.append(c);
    }
    row3.append(chips);
    card.append(row3);

    const custom = h('textarea', 'custom'); custom.rows = 3; custom.value = this.ctx.getCustom();
    custom.placeholder = 'Optional: paste text from your own field (medical, legal, programming…) and it will be mixed into the real-text part of your plan.';
    custom.setAttribute('aria-label', 'Your own practice text');
    custom.addEventListener('change', () => { void this.ctx.setCustom(custom.value).then(() => this.ctx.toast('Saved your practice text.')); });
    card.append(h('span', 'field-label', 'Your own text'), custom);
    return card;
  }

  private libraryCard(): HTMLElement {
    const card = h('section', 'card');
    card.append(h('h2', '', 'Lesson library'), h('p', 'sub', 'Pick any lesson and practise it right now. The text still aims at your weak spots.'));
    const grid = h('div', 'lessons-grid');
    for (const t of FREE_LESSONS) {
      const d = LESSONS[t];
      const c = h('button', 'lesson-card'); c.type = 'button';
      c.append(h('b', '', d.name), h('span', '', d.blurb));
      c.addEventListener('click', () => this.startFree(t));
      grid.append(c);
    }
    card.append(grid);
    return card;
  }

  /* ------------------------------------------------------------------ session */
  startSession(): void { void this.play(this.runner(), null); }
  startFree(lesson: LessonType, nodeId?: string): void { void this.play(this.runner(), { lesson, node: nodeId }); }

  private async play(runner: SessionRunner, free: { lesson: LessonType; node?: string } | null): Promise<void> {
    this.endSession();
    this.inSession = true;
    this.host.replaceChildren();
    const model = this.ctx.getModel();
    const prefs = this.ctx.getPrefs();

    const card = h('section', 'card session');
    const head = h('div', 'session-head');
    const phase = h('span', 'phase-chip');
    const title = h('h2', 'extitle');
    head.append(phase, title);
    const timebar = h('div', 'bar'); const fill = h('div', 'fill'); timebar.append(fill);
    const timelbl = h('span', 'sub timelbl');
    const why = h('details', 'whybox');
    const meta = h('div', 'metarow');
    const hud = { wpm: h('b', '', '0'), acc: h('b', '', '100%') };
    const hudBox = h('div', 'hud');
    const cell = (l: string, el: HTMLElement) => { const c = h('div', 'hudcell'); c.append(el, h('small', '', l)); return c; };
    hudBox.append(cell('WPM', hud.wpm), cell('accuracy', hud.acc));
    const flags = h('div', 'flags');
    const pulse = h('span', 'pulse'); pulse.hidden = true;
    const live = h('p', 'livehint'); live.setAttribute('role', 'status');
    meta.append(hudBox, flags, pulse);
    const padHost = h('div');
    const guideHost = h('div');
    const result = h('div', 'resultcard hidden');
    const actions = h('div', 'actions');

    let current: Exercise | null = null;
    const finishAll = () => {
      this.clearTimers(); sound.stopMetronome();
      const sm = runner.summary();
      this.pad?.destroy(); this.pad = null; this.inSession = false;
      this.host.replaceChildren();
      const s = h('section', 'card summary');
      s.append(h('h2', '', free ? 'Practice finished' : 'Session complete'));
      const grid = h('div', 'grid');
      const c = (l: string, v: string, sub?: string) => { const e = h('div', 'card2'); e.append(h('small', '', l), h('strong', '', v)); if (sub) e.append(h('em', '', sub)); grid.append(e); };
      c('Time', `${sm.minutes.toFixed(1)} min`, `${sm.exercises} exercises`);
      c('Average speed', `${sm.avgNetWpm.toFixed(1)} WPM`);
      c('Average accuracy', `${(sm.avgAccuracy * 100).toFixed(1)}%`);
      const d = sm.baselineBefore - sm.baselineAfter;
      c('Steady pace', `${Math.round(12000 / sm.baselineAfter)} WPM`, Math.abs(d) < 1 ? 'about the same as before' : d > 0 ? `${Math.round(d)} ms per key faster than at the start` : `${Math.round(-d)} ms per key slower than at the start`);
      s.append(grid);
      if (sm.nextUp) s.append(h('p', '', `Next on your course: ${sm.nextUp}.`));
      const a = h('div', 'actions');
      a.append(btn('Back to today', () => this.show(), 'btn primary'), btn('See the course map', () => { this.show(); this.ctx.goCourse(); }));
      s.append(a);
      this.host.append(s);
    };

    const showEx = (ex: Exercise) => {
      current = ex;
      sound.stopMetronome();
      phase.textContent = PHASE_LABEL[ex.phase];
      title.textContent = ex.title;
      why.replaceChildren(h('summary', '', 'Why this exercise?'));
      const u = h('ul', 'why'); ex.why.forEach((w) => u.append(h('li', '', w))); why.append(u);
      const lesson = LESSONS[ex.lesson];
      flags.replaceChildren(h('span', 'flag', lesson.name));
      if (ex.flags.speedLocked) flags.append(h('span', 'flag', 'Speed locked: accuracy only'));
      if (ex.flags.accuracyRelaxed) flags.append(h('span', 'flag', 'Push the pace'));
      if (ex.targetWpm) flags.append(h('span', 'flag', `Aim for ${ex.targetWpm} WPM`));
      if (ex.flags.blind) flags.append(h('span', 'flag', 'Read it, then type from memory'));
      if (ex.flags.noTimer) flags.append(h('span', 'flag', 'No pressure'));
      hudBox.style.visibility = ex.flags.noTimer ? 'hidden' : 'visible';
      hud.wpm.parentElement!.style.visibility = ex.flags.speedLocked ? 'hidden' : 'visible';
      if (!free) {
        const frac = Math.min(1, runner.elapsedMinutes / prefs.dailyMinutes);
        fill.style.width = `${Math.round(frac * 100)}%`;
        timelbl.textContent = `${runner.elapsedMinutes.toFixed(1)} of ${prefs.dailyMinutes} min`;
      } else { fill.style.width = '0%'; timelbl.textContent = 'Free practice. Stop whenever you like.'; }
      result.classList.add('hidden');
      live.textContent = '';
      pad.load(ex.text, { errorMode: ex.errorMode, backspace: ex.backspace, layout: this.ctx.getLayout(), blind: ex.flags.blind });
      guide.setLayout(this.ctx.getLayout()); guide.update(ex.text[0] ?? null); guide.nextTip();
      if (ex.flags.metronome) {
        pulse.hidden = false;
        sound.startMetronome(ex.flags.metronome.bpm, () => { pulse.classList.remove('beat'); void pulse.offsetWidth; pulse.classList.add('beat'); });
        flags.append(h('span', 'flag', `Beat: ${ex.flags.metronome.bpm} per minute${ex.flags.metronome.everyKeys === 2 ? ' (every 2nd key)' : ''}`));
      } else pulse.hidden = true;
      pad.focus();
    };
    const step = () => {
      const ex = free ? runner.free(free.lesson, free.node) : runner.next();
      if (!ex) finishAll(); else showEx(ex);
    };

    const onFinish = (s: TypingSession) => {
      sound.stopMetronome();
      const ex = current;
      if (!ex) return;
      const out = runner.complete(s);
      if (!out.accepted) { live.textContent = out.reason ?? 'That one did not count.'; this.timers.push(window.setTimeout(() => showEx(ex), 1000)); return; }
      this.ctx.addRecent(ex.text);
      this.ctx.onSession(s, ex);
      void this.ctx.svc.saveModel(this.ctx.getProfile().id, model);
      void this.ctx.svc.addSession({ profileId: this.ctx.getProfile().id, t: Date.now(), scenario: LESSONS[ex.lesson].scenario, expected: s.expected, typed: s.typed, metrics: s.metrics(), keystrokes: s.keystrokes });
      const m = out.metrics!;
      result.classList.remove('hidden');
      result.replaceChildren();
      const chips = h('div', 'chips');
      [`${Math.round(m.netWpm)} WPM`, `${Math.round(m.rawAccuracy * 100)}% accurate`, `${Math.round(m.effectiveWpm)} effective`].forEach((t) => chips.append(h('span', 'chip', t)));
      result.append(chips, h('p', '', out.advice ?? ''));
      if (out.breakSuggested) {
        result.append(h('p', 'note', 'Your speed and accuracy are both dipping. A short break (a minute of stretching your hands) will help.'));
        const a = h('div', 'actions'); a.append(btn('Keep going', step, 'btn primary'), btn('End session', finishAll));
        result.append(a);
      } else this.timers.push(window.setTimeout(step, 1500));
    };
    const guide = new KeyboardGuide(guideHost, this.ctx.getGuide());
    const pad = new TypingPad(padHost, { onFinish, onRestartKey: () => current && showEx(current), onInput: (s) => guide.update(s.expected[s.length] ?? null) }, 'Tab / Esc restarts this exercise.');
    this.pad = pad;

    actions.append(
      btn('Skip this exercise', () => { runner.skip(); step(); }),
      btn(free ? 'Stop practising' : 'End session', finishAll),
    );
    card.append(head, timebar, timelbl, why, meta, live, padHost, guideHost, result, actions);
    this.host.append(card);

    // Live coaching: a gentle hint from the last few keystrokes (never blocks typing).
    this.timers.push(window.setInterval(() => {
      const s = this.pad?.hasSession ? this.pad.session : null;
      if (!s || s.finished || s.startT === null) return;
      const m = s.metrics(performance.now());
      hud.wpm.textContent = String(Math.round(m.netWpm));
      hud.acc.textContent = `${Math.round(m.rawAccuracy * 100)}%`;
      const hint = DifficultyController.live(s, model.baselineMs());
      live.textContent = hint === 'slow' ? 'Errors are creeping in. Ease off a little.' : hint === 'fast' ? (current?.flags.speedLocked ? 'Too fast for this drill. Slow down.' : 'You are flying! The next text will be harder.') : '';
    }, 250));

    step();
  }
}
