import { sound } from '../audio/engine.ts';
import { languageById } from '../data/languages.ts';
import { FallingGame, type GameMode } from '../games/falling.ts';
import { btn, h } from './dom.ts';

export interface GameResult { mode: GameMode; score: number; seconds: number; wordsCleared: number; accuracy: number; maxCombo: number }
export interface FallingCtx { onGame: (r: GameResult) => Promise<void>; getBest: () => { falling: number; survival: number }; goBack: () => void }
const LANGS = ['en', 'rur', 'es', 'fr', 'de'];

/** Falling Words and Survival. Type a falling word before it hits the floor. */
export class FallingView {
  private host: HTMLElement;
  private ctx: FallingCtx;
  private raf = 0;
  private game: FallingGame | null = null;
  private els = new Map<number, HTMLElement>();
  private field = h('div', 'gamefield');
  private hud = { score: h('b', '0'), level: h('b', '1'), lives: h('b', ''), combo: h('b', '0') };
  private sink = h('textarea', 'sink');
  private last = 0;
  private lang = 'en';
  private mode: GameMode = 'falling';
  private reported = false;

  constructor(host: HTMLElement, ctx: FallingCtx) { this.host = host; this.ctx = ctx; }
  leave(): void { cancelAnimationFrame(this.raf); this.raf = 0; if (this.game?.state.status === 'running') this.game.end(); }

  show(mode: GameMode): void {
    this.leave();
    this.mode = mode;
    this.host.replaceChildren();
    const best = this.ctx.getBest();
    const card = h('section', 'card');
    card.append(h('h2', '', mode === 'falling' ? 'Falling Words' : 'Survival'),
      h('p', 'sub', mode === 'falling' ? 'Words fall. Type one to clear it. Three lives, and it speeds up every 8 words.' : 'One life, and the pace never stops rising. How long can you last?'),
      h('p', 'sub', mode === 'falling' ? `Your best score: ${best.falling}` : `Your best: ${best.survival} seconds`));
    const sel = h('select'); sel.setAttribute('aria-label', 'Word list');
    LANGS.forEach((id) => { const l = languageById(id); const o = h('option', '', l.name); o.value = id; o.selected = id === this.lang; sel.append(o); });
    sel.addEventListener('change', () => { this.lang = sel.value; });
    const row = h('label', 'ctl'); row.append(h('span', '', 'Word list'), sel);
    const a = h('div', 'actions');
    a.append(btn('Start', () => this.start(), 'btn primary big'), btn('Back to games', () => this.ctx.goBack()));
    card.append(row, a);
    this.host.append(card);
  }

  private start(): void {
    this.host.replaceChildren();
    this.reported = false;
    this.game = new FallingGame({ mode: this.mode, words: languageById(this.lang).words, rng: Math.random });
    this.els.clear();
    this.field = h('div', 'gamefield');
    this.field.append(this.sink);
    const card = h('section', 'card');
    const hudBox = h('div', 'hud');
    const cell = (l: string, el: HTMLElement) => { const c = h('div', 'hudcell'); c.append(el, h('small', '', l)); return c; };
    hudBox.append(cell('score', this.hud.score), cell(this.mode === 'falling' ? 'level' : 'seconds', this.hud.level), cell(this.mode === 'falling' ? 'lives' : 'life', this.hud.lives), cell('combo', this.hud.combo));
    card.append(hudBox, this.field, h('p', 'hint', 'Type the words as they fall. Esc ends the game.'), btn('End game', () => { this.game?.end(); this.finishIfOver(); }));
    this.host.append(card);
    this.sink.value = '';
    this.sink.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); this.game?.end(); this.finishIfOver(); return; }
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      sound.unlock(); sound.keyDown(e.key);
      if (this.game?.type(e.key) === 'miss') sound.wrongKey();
      this.render();
    });
    this.field.addEventListener('pointerdown', (e) => { e.preventDefault(); this.sink.focus(); });
    this.game.start();
    this.last = performance.now();
    this.render();
    this.sink.focus();
    const loop = () => { const now = performance.now(); this.tick(Math.min(100, now - this.last)); this.last = now; if (this.game?.state.status === 'running') this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  /** Advance the game by dt ms and redraw. (The animation loop calls this every frame.) */
  tick(dtMs: number): void { this.game?.step(dtMs); this.render(); this.finishIfOver(); }

  private render(): void {
    const g = this.game;
    if (!g) return;
    const s = g.state;
    this.hud.score.textContent = String(s.score);
    this.hud.level.textContent = this.mode === 'falling' ? String(s.level) : String(Math.floor(s.elapsedMs / 1000));
    this.hud.lives.textContent = this.mode === 'falling' ? '●'.repeat(Math.max(0, s.lives)) || '–' : s.lives > 0 ? '●' : '–';
    this.hud.combo.textContent = String(s.combo);
    const live = new Set(s.words.map((w) => w.id));
    for (const [id, el] of this.els) if (!live.has(id)) { el.remove(); this.els.delete(id); }
    for (const w of s.words) {
      let el = this.els.get(w.id);
      if (!el) { el = h('span', 'gword'); this.els.set(w.id, el); this.field.append(el); }
      el.style.left = `${w.x * 100}%`; el.style.top = `${w.y * 100}%`;
      const typed = w.id === s.targetId ? s.typed : 0;
      el.classList.toggle('target', w.id === s.targetId);
      el.replaceChildren(h('b', '', w.text.slice(0, typed)), document.createTextNode(w.text.slice(typed)));
    }
  }

  private finishIfOver(): void {
    const g = this.game;
    if (!g || g.state.status !== 'over' || this.reported) return;
    this.reported = true;
    cancelAnimationFrame(this.raf);
    const s = g.state;
    const res: GameResult = { mode: this.mode, score: s.score, seconds: Math.round(s.elapsedMs / 1000), wordsCleared: s.wordsCleared, accuracy: g.accuracy, maxCombo: s.maxCombo };
    sound.finished();
    this.host.replaceChildren();
    const card = h('section', 'card summary');
    card.append(h('h2', '', 'Game over'));
    const grid = h('div', 'grid');
    const tile = (l: string, v: string) => { const c = h('div', 'card2'); c.append(h('small', '', l), h('strong', '', v)); grid.append(c); };
    tile('Score', String(res.score)); tile('Words cleared', String(res.wordsCleared)); tile('Time', `${res.seconds} s`); tile('Accuracy', `${(res.accuracy * 100).toFixed(0)}%`); tile('Best combo', String(res.maxCombo));
    const a = h('div', 'actions');
    a.append(btn('Play again', () => this.show(this.mode), 'btn primary'), btn('Back to games', () => this.ctx.goBack()));
    card.append(grid, a);
    this.host.append(card);
    void this.ctx.onGame(res);
  }
}
