import { Targets } from '../generator/targets.ts';
import { generate, normText } from '../generator/generate.ts';
import type { Layout } from '../input/layouts.ts';
import type { TypingSession } from '../input/session.ts';
import type { LearnerModel } from '../model/learner.ts';
import { botGhost, packOutcome, pickGhosts, raceOutcome, type GhostRun, type RaceOutcome } from '../ranking/ghost.ts';
import type { SessionRecordLike } from '../ranking/types.ts';
import type { Profile } from '../storage/profiles.ts';
import { btn, h } from './dom.ts';
import { TypingPad } from './typingPad.ts';

export interface RaceCtx {
  getProfile: () => Profile; getModel: () => LearnerModel; getLayout: () => Layout;
  listSessions: () => Promise<SessionRecordLike[]>; getRecent: () => string[];
  onResult: (s: TypingSession, outcome: RaceOutcome, ghost: GhostRun) => Promise<void>;
  goProgress: () => void;
}
type Kind = 'best' | 'last' | 'bot' | 'pack';
type Opp = { kind: 'best' | 'last' } | { kind: 'bot' | 'pack'; wpm: number };
const PACK = [0.8, 1, 1.2];

export class RaceView {
  private host: HTMLElement;
  private ctx: RaceCtx;
  private pad: TypingPad | null = null;
  private timer = 0;
  constructor(host: HTMLElement, ctx: RaceCtx) { this.host = host; this.ctx = ctx; }

  leave(): void { window.clearInterval(this.timer); }
  private clear(): void { this.leave(); this.pad?.destroy(); this.pad = null; this.host.replaceChildren(); }

  async show(preselect?: Kind): Promise<void> {
    this.clear();
    const { best, last } = pickGhosts(await this.ctx.listSessions());
    const base = this.ctx.getModel().baselineMs();
    let wpm = Math.max(20, Math.min(150, Math.round(12000 / base)));
    let choice: Kind = preselect && (preselect !== 'best' || best) && (preselect !== 'last' || last) ? preselect : best ? 'best' : 'bot';

    const hero = h('section', 'hero'); hero.append(h('h1', '', 'Races'), h('p', 'sub', 'Race a replay of your own best or latest run, one bot, or a whole pack. You win by finishing first with at least 90% accuracy.'));
    const card = h('section', 'card');
    const grid = h('div', 'sound-grid');
    const opts: { kind: Kind; title: string; sub: string; ok: boolean }[] = [
      { kind: 'best', title: 'Your best run', sub: best ? `${best.label}. Beat yourself.` : 'Finish a few exercises of 40+ characters to unlock this.', ok: !!best },
      { kind: 'last', title: 'Your last run', sub: last ? `${last.label}. Are you improving?` : 'Finish an exercise of 40+ characters to unlock this.', ok: !!last },
      { kind: 'bot', title: 'A bot', sub: 'Calibrated to exactly the speed you choose.', ok: true },
      { kind: 'pack', title: 'Bot pack', sub: 'Three bots at 80%, 100% and 120% of the speed you choose. Finish first to win.', ok: true },
    ];
    const botRow = h('div', 'row');
    const slider = h('input'); slider.type = 'range'; slider.min = '20'; slider.max = '150'; slider.value = String(wpm); slider.setAttribute('aria-label', 'Bot speed in WPM');
    const lbl = h('span', 'sub', `${wpm} WPM`);
    slider.addEventListener('input', () => { wpm = Number(slider.value); lbl.textContent = `${wpm} WPM`; });
    botRow.append(h('label', 'field-label', 'Bot speed'), slider, lbl);
    const cards: HTMLButtonElement[] = [];
    const paint = () => { opts.forEach((o, i) => cards[i]!.setAttribute('aria-pressed', String(choice === o.kind))); botRow.hidden = choice !== 'bot' && choice !== 'pack'; };
    for (const o of opts) {
      const c = h('button', 'sound-card'); c.type = 'button'; c.disabled = !o.ok; c.append(h('b', '', o.title), h('span', '', o.sub));
      c.addEventListener('click', () => { choice = o.kind; paint(); });
      cards.push(c); grid.append(c);
    }
    card.append(grid, botRow, btn('Start the race', () => { this.start(choice === 'bot' || choice === 'pack' ? { kind: choice, wpm } : { kind: choice }, best, last); }, 'btn primary big'));
    this.host.append(hero, card);
    paint();
  }

  private start(opp: Opp, best: GhostRun | null, last: GhostRun | null): void {
    this.clear();
    const model = this.ctx.getModel();
    let ghosts: GhostRun[];
    if (opp.kind === 'best' && best) ghosts = [best];
    else if (opp.kind === 'last' && last) ghosts = [last];
    else {
      const avoid = new Set(this.ctx.getRecent().map(normText));
      const text = generate({ mode: 'sentences', targets: Targets.fromModel(model, { layout: this.ctx.getLayout() }), rng: Math.random, length: 120, difficulty: 0.4, layout: this.ctx.getLayout(), avoid }).text;
      const w = 'wpm' in opp ? opp.wpm : 60;
      ghosts = opp.kind === 'pack' ? PACK.map((f) => botGhost(text, w * f, Math.random)) : [botGhost(text, w, Math.random)];
    }
    const lead = ghosts.reduce((a, g) => (g.finishMs < a.finishMs ? g : a));
    const text = lead.text;
    const pack = ghosts.length > 1;
    const card = h('section', 'card session');
    card.append(h('span', 'phase-chip', pack ? 'Pack race' : 'Race'), h('h2', 'extitle', pack ? `You vs ${ghosts.length} bots` : `You vs ${lead.label}`));
    const lane = (who: string, cls: string) => { const r = h('div', `lane ${cls}`); const b = h('div', 'bar'); const f = h('div', 'fill'); b.append(f); const p = h('span', 'pct', '0%'); r.append(h('span', 'lane-l', who), b, p); card.append(r); return { f, p }; };
    const you = lane('You', 'you');
    const lanes = ghosts.map((g, i) => lane(pack ? `Bot ${Math.round(g.wpm)}` : g.kind === 'bot' ? 'Bot' : 'Ghost', `ghost${pack ? ` g${i}` : ''}`));
    const live = h('p', 'livehint'); live.setAttribute('role', 'status');
    const padHost = h('div');
    const result = h('div', 'resultcard hidden');
    const actions = h('div', 'actions');
    card.append(live, padHost, result, actions);
    this.host.append(card);

    const opts = { errorMode: 'continue' as const, backspace: 'allow' as const, layout: this.ctx.getLayout() };
    const reset = (p: { f: HTMLElement; p: HTMLElement }) => { p.f.style.width = '0%'; p.p.textContent = '0%'; };
    const reload = () => { result.classList.add('hidden'); live.textContent = 'Start typing: the race begins with your first key.'; pad.load(text, opts); pad.setGhost(0); reset(you); lanes.forEach(reset); pad.focus(); };
    const pad = new TypingPad(padHost, {
      onRestartKey: reload,
      onFinish: (s) => {
        window.clearInterval(this.timer);
        const m = s.metrics();
        const u = { finished: true, finishMs: m.durationMs, netAccuracy: m.netAccuracy };
        const outcome = pack ? packOutcome(u, ghosts) : raceOutcome(u, lead);
        pad.setGhost(null);
        result.classList.remove('hidden'); result.replaceChildren();
        const chips = h('div', 'chips');
        [outcome.won ? 'You win!' : 'Not this time', `${Math.round(m.netWpm)} WPM`, `${(m.rawAccuracy * 100).toFixed(0)}% accurate`, pack ? `Pack: ${ghosts.map((g) => Math.round(g.wpm)).join(', ')} WPM` : `${lead.kind === 'bot' ? 'Bot' : 'Ghost'}: ${Math.round(lead.wpm)} WPM`].forEach((t, i) => chips.append(h('span', i === 0 ? `chip ${outcome.won ? 'ok' : ''}` : 'chip', t)));
        result.append(chips, h('p', '', outcome.reason));
        void this.ctx.onResult(s, outcome, lead);
      },
    }, 'Tab / Esc restarts the race.');
    this.pad = pad;
    actions.append(btn('Race again', reload, 'btn primary'), btn('Choose another opponent', () => { void this.show(); }), btn('See my progress', () => this.ctx.goProgress()));
    reload();

    // Every opponent runs on its own clock, starting at your first key.
    this.timer = window.setInterval(() => {
      const s = pad.hasSession ? pad.session : null;
      if (!s || s.startT === null || s.finished) return;
      const elapsed = performance.now() - s.startT;
      pad.setGhost(lead.positionAt(elapsed));
      const yp = Math.round((s.length / text.length) * 100);
      you.f.style.width = `${yp}%`; you.p.textContent = `${yp}%`;
      let ahead = 0;
      ghosts.forEach((g, i) => { const gp = Math.round((g.positionAt(elapsed) / text.length) * 100); lanes[i]!.f.style.width = `${gp}%`; lanes[i]!.p.textContent = `${gp}%`; if (gp > yp) ahead++; });
      live.textContent = ahead === 0 ? 'You are in front!' : pack ? `${ahead} bot${ahead === 1 ? ' is' : 's are'} ahead. Stay accurate!` : 'Catch up! Stay accurate.';
    }, 50);
  }
}
