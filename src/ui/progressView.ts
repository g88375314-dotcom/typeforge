import { ACHIEVEMENTS } from '../ranking/achievements.ts';
import { cardData, drawCard, CARD_H, CARD_W, type CardKind, type Ctx2D } from '../ranking/card.ts';
import { skillView, summarize } from '../ranking/engine.ts';
import { BOARD_LABEL, type BoardId, type BoardRow } from '../ranking/leaderboard.ts';
import { SUSTAIN, TIER_NAMES, levelFloor, levelName, xpForLevel } from '../ranking/rating.ts';
import { dayKey, longestStreak, type RankingState } from '../ranking/state.ts';
import type { SessionRecordLike } from '../ranking/types.ts';
import type { LearnerModel } from '../model/learner.ts';
import type { Profile } from '../storage/profiles.ts';
import { renderBadge, renderRadar, renderSparkline } from './charts.ts';
import { btn, h } from './dom.ts';

export interface ProgressCtx {
  getProfile: () => Profile; getModel: () => LearnerModel; getState: () => Promise<RankingState>;
  getDailyGoal: () => number; theme: () => 'dark' | 'light';
  boards: () => Promise<Record<BoardId, BoardRow[]>>; latestSession: () => Promise<SessionRecordLike | null>;
  goRace: () => void; goPlacement: () => void; toast: (m: string) => void;
}
const AXES: [keyof ReturnType<typeof skillView>, string][] = [['accuracy', 'Accuracy'], ['speed', 'Speed'], ['rhythm', 'Rhythm'], ['endurance', 'Endurance'], ['symbols', 'Symbols'], ['numbers', 'Numbers'], ['code', 'Code']];
const fmt = (n: number) => n.toLocaleString();

export class ProgressView {
  private host: HTMLElement;
  private ctx: ProgressCtx;
  private board: BoardId = 'rating';
  constructor(host: HTMLElement, ctx: ProgressCtx) { this.host = host; this.ctx = ctx; }

  async render(): Promise<void> {
    const [state, boards] = await Promise.all([this.ctx.getState(), this.ctx.boards()]);
    const model = this.ctx.getModel();
    const goal = this.ctx.getDailyGoal();
    const now = Date.now();
    const sum = summarize(state, now, goal);
    this.host.replaceChildren();

    /* ---- rank ---- */
    const hero = h('section', 'card rankhero');
    hero.append(renderBadge(sum.initialised ? sum.tier.charAt(0) : '?', Math.min(5, Math.floor(state.level / 3))));
    const info = h('div', 'rankinfo');
    info.append(h('span', 'phase-tag', sum.initialised ? 'Your rank' : 'Unranked'), h('h1', '', sum.initialised ? sum.levelName : 'Not rated yet'));
    if (sum.initialised) {
      info.append(h('p', 'sub', `Rating ${fmt(sum.rating)} ± ${sum.rd}. The ± shrinks as TypeForge learns how you type.`));
      if (state.level < 15) {
        const next = levelFloor(state.level + 1);
        const pips = h('div', 'pips'); pips.setAttribute('aria-label', `${state.promo} of ${SUSTAIN} promotion sessions`);
        for (let i = 0; i < SUSTAIN; i++) pips.append(h('i', i < state.promo ? 'on' : ''));
        info.append(pips, h('p', 'sub', `Next: ${levelName(state.level + 1)} at rating ${Math.round(next)}. Promotion needs ${SUSTAIN} strong sessions in a row (${state.promo} so far), so one lucky run is never enough.`));
      } else info.append(h('p', 'sub', 'You have reached the top of the ladder.'));
    } else {
      info.append(h('p', 'sub', 'Take the placement test, or finish a few exercises, and your rank appears here.'), btn('Take the placement test', () => this.ctx.goPlacement(), 'btn primary'));
    }
    const xpNow = xpForLevel(sum.xpLevel), xpNext = xpForLevel(sum.xpLevel + 1);
    const bar = h('div', 'bar'); const fill = h('div', 'fill'); fill.style.width = `${Math.round(((sum.xp - xpNow) / (xpNext - xpNow)) * 100)}%`; bar.append(fill);
    info.append(h('p', 'xpline', `Level ${sum.xpLevel} · ${fmt(sum.xp)} XP · ${fmt(xpNext - sum.xp)} to level ${sum.xpLevel + 1}`), bar);
    const chips = h('div', 'chips');
    chips.append(h('span', 'chip', `Streak ${sum.streak} day${sum.streak === 1 ? '' : 's'}`), h('span', 'chip', `Best streak ${Math.max(sum.best, longestStreak(state.days))}`), h('span', 'chip', `${fmt(state.keystrokes)} keystrokes`));
    info.append(chips);
    if (state.flagged) info.append(h('p', 'note', `${state.flagged} run${state.flagged === 1 ? ' was' : 's were'} not counted by the anti-cheat checks (automation, impossible speed or machine-regular timing).`));
    hero.append(info);
    this.host.append(hero);

    /* ---- goals ---- */
    const goals = h('section', 'card');
    goals.append(h('h2', '', 'Goals'));
    const goalRow = (label: string, v: number, max: number, text: string) => {
      const r = h('div', 'goal'); const b = h('div', 'bar'); const f = h('div', 'fill'); f.style.width = `${Math.min(100, Math.round((v / max) * 100))}%`; b.append(f);
      r.append(h('span', 'goal-l', label), b, h('span', 'sub', text)); goals.append(r);
    };
    goalRow('Today', sum.todayMinutes, goal, `${sum.todayMinutes.toFixed(1)} of ${goal} min`);
    goalRow('This week', sum.weekDays, 5, `${sum.weekDays} of 5 days on target`);
    this.host.append(goals);

    /* ---- skills + history ---- */
    const skills = skillView(state, model);
    const sk = h('section', 'card');
    sk.append(h('h2', '', 'Skills'), h('p', 'sub', 'Speed, accuracy, rhythm and endurance come from your exercises; symbols, numbers and code come from your skill model.'));
    const two = h('div', 'twocol');
    two.append(renderRadar(AXES.map(([k, label]) => ({ label, value: skills[k] }))));
    const hist = h('div'); hist.append(h('h3', '', 'Rating history'), renderSparkline(state.history));
    two.append(hist);
    sk.append(two);
    this.host.append(sk);

    /* ---- personal bests ---- */
    const pbs = h('section', 'card'); pbs.append(h('h2', '', 'Personal bests'));
    const grid = h('div', 'grid');
    const tile = (l: string, v: string, sub?: string) => { const c = h('div', 'card2'); c.append(h('small', '', l), h('strong', '', v)); if (sub) c.append(h('em', '', sub)); grid.append(c); };
    const when = (t?: number) => (t ? new Date(t).toLocaleDateString() : undefined);
    tile('Speed', state.pbs.netWpm ? `${state.pbs.netWpm.value.toFixed(1)} WPM` : '—', when(state.pbs.netWpm?.t));
    tile('Effective speed', state.pbs.effectiveWpm ? `${state.pbs.effectiveWpm.value.toFixed(1)} WPM` : '—', when(state.pbs.effectiveWpm?.t));
    tile('Accuracy', state.pbs.accuracy ? `${(state.pbs.accuracy.value * 100).toFixed(1)}%` : '—', when(state.pbs.accuracy?.t));
    tile('Burst', state.pbs.burstWpm ? `${Math.round(state.pbs.burstWpm.value)} WPM` : '—', when(state.pbs.burstWpm?.t));
    tile('Cleanest run', state.pbs.longestRun ? `${Math.round(state.pbs.longestRun.value)} keys` : '—', when(state.pbs.longestRun?.t));
    tile('Ghost races', `${state.races.won} won · ${state.races.lost} lost`);
    pbs.append(grid, btn('Race a ghost', () => this.ctx.goRace(), 'btn primary'));
    this.host.append(pbs);

    /* ---- achievements ---- */
    const done = ACHIEVEMENTS.filter((a) => state.achievements[a.id]).length;
    const ach = h('section', 'card');
    ach.append(h('h2', '', 'Achievements'), h('p', 'sub', `${done} of ${ACHIEVEMENTS.length} unlocked`));
    const ag = h('div', 'achgrid');
    for (const a of ACHIEVEMENTS) {
      const t = state.achievements[a.id];
      const c = h('div', t ? 'ach on' : 'ach');
      c.append(h('span', 'glyph', a.glyph), h('b', '', a.name), h('span', 'sub', a.blurb), h('em', '', t ? `Unlocked ${new Date(t).toLocaleDateString()}` : `+${a.xp} XP`));
      ag.append(c);
    }
    ach.append(ag);
    this.host.append(ach);

    /* ---- leaderboards ---- */
    const lb = h('section', 'card');
    lb.append(h('h2', '', 'Leaderboards'), h('p', 'sub', 'Local only: the profiles on this device. Nothing is uploaded.'));
    const seg = h('div', 'seg');
    (Object.keys(BOARD_LABEL) as BoardId[]).forEach((id) => {
      const b = h('button', 'segbtn', BOARD_LABEL[id]); b.type = 'button'; b.setAttribute('aria-checked', String(this.board === id));
      b.addEventListener('click', () => { this.board = id; void this.render(); });
      seg.append(b);
    });
    const table = h('table', 'board');
    for (const r of boards[this.board]) {
      const tr = h('tr', r.you ? 'you' : ''); tr.append(h('td', 'rk', String(r.rank)), h('td', '', r.you ? `${r.name} (you)` : r.name), h('td', 'val', r.display)); table.append(tr);
    }
    lb.append(seg, table);
    this.host.append(lb);

    /* ---- share ---- */
    const share = h('section', 'card');
    share.append(h('h2', '', 'Share a result card'), h('p', 'sub', 'The image is drawn on your device. No server and no upload; save it or copy it wherever you like.'));
    const preview = h('div', 'cardpreview');
    const actions = h('div', 'actions');
    for (const [kind, label] of [['rank', 'Rank card'], ['best', 'Personal best'], ['latest', 'Latest result']] as [CardKind, string][]) actions.append(btn(label, () => { void this.makeCard(kind, state, preview); }));
    share.append(actions, preview);
    this.host.append(share);
    void TIER_NAMES;
  }

  private async makeCard(kind: CardKind, state: RankingState, into: HTMLElement): Promise<void> {
    const latest = kind === 'latest' ? await this.ctx.latestSession() : null;
    const data = cardData(kind, { name: this.ctx.getProfile().name, state, latest, theme: this.ctx.theme(), now: Date.now() });
    const canvas = document.createElement('canvas');
    canvas.width = CARD_W; canvas.height = CARD_H; canvas.className = 'cardcanvas';
    const c = canvas.getContext('2d') as unknown as Ctx2D | null;
    if (!c) { this.ctx.toast('Your browser cannot draw the card.'); return; }
    drawCard(c, data);
    const row = h('div', 'actions');
    const blob = () => new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), 'image/png'));
    row.append(
      btn('Download PNG', () => { void blob().then((b) => { if (!b) return; const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `typeforge-${kind}-${dayKey(Date.now())}.png`; a.click(); URL.revokeObjectURL(a.href); this.ctx.toast('Card saved.'); }); }, 'btn primary'),
      btn('Copy image', () => {
        void blob().then(async (b) => {
          const CI = (globalThis as unknown as { ClipboardItem?: new (d: Record<string, Blob>) => unknown }).ClipboardItem;
          const clip = (navigator as unknown as { clipboard?: { write: (d: unknown[]) => Promise<void> } }).clipboard;
          if (!b || !CI || !clip) { this.ctx.toast('Copying images is not supported here. Use Download instead.'); return; }
          await clip.write([new CI({ 'image/png': b })]); this.ctx.toast('Image copied.');
        }).catch(() => this.ctx.toast('Could not copy the image. Use Download instead.'));
      }),
    );
    into.replaceChildren(canvas, row);
  }
}
