import { pick, type Rng } from '../util/rand.ts';

export type GameMode = 'falling' | 'survival';
export interface FallingWord { id: number; text: string; x: number; y: number }
export interface GameState {
  mode: GameMode; words: FallingWord[]; targetId: number | null; typed: number;
  score: number; combo: number; maxCombo: number; lives: number; level: number;
  elapsedMs: number; status: 'ready' | 'running' | 'over'; wordsCleared: number; keystrokes: number; mistakes: number;
}
export interface GameOpts { mode: GameMode; words: string[]; rng: Rng; lives?: number }

/**
 * Falling Words: words drift down; type one to clear it before it lands. Three lives, and it speeds up every 8 words.
 * Survival: one life, and the pace rises continuously the longer you last.
 * y runs from 0 (top) to 1 (the floor).
 */
export class FallingGame {
  state: GameState;
  private opts: GameOpts;
  private nextId = 1;
  private spawnIn = 0;

  constructor(opts: GameOpts) {
    this.opts = opts;
    this.state = { mode: opts.mode, words: [], targetId: null, typed: 0, score: 0, combo: 0, maxCombo: 0, lives: opts.lives ?? (opts.mode === 'survival' ? 1 : 3), level: 1, elapsedMs: 0, status: 'ready', wordsCleared: 0, keystrokes: 0, mistakes: 0 };
  }

  get accuracy(): number { return this.state.keystrokes ? (this.state.keystrokes - this.state.mistakes) / this.state.keystrokes : 1; }
  /** Fall speed in screen-heights per second. */
  speed(): number { const s = this.state; return s.mode === 'falling' ? 0.06 + 0.012 * (s.level - 1) : 0.08 + 0.0006 * (s.elapsedMs / 1000); }
  spawnInterval(): number { const s = this.state; return s.mode === 'falling' ? Math.max(900, 2600 - (s.level - 1) * 150) : Math.max(500, 1900 - (s.elapsedMs / 1000) * 9); }
  private maxLen(): number { const s = this.state; return Math.min(10, s.mode === 'falling' ? 3 + s.level : 3 + Math.floor(s.elapsedMs / 20000)); }

  start(): void { this.state.status = 'running'; this.spawn(); this.spawnIn = this.spawnInterval(); }
  end(): void { this.state.status = 'over'; }

  private spawn(): void {
    const ok = this.opts.words.filter((w) => /^\p{L}+$/u.test(w) && w.length >= 3 && w.length <= this.maxLen());
    const pool = ok.length ? ok : this.opts.words;
    const onScreen = this.state.words;
    // Prefer words that start with a letter nobody else on screen starts with, so the first key picks one word.
    const firsts = new Set(onScreen.map((w) => w.text[0]!.toLowerCase()));
    const fresh = pool.filter((w) => !firsts.has(w[0]!.toLowerCase()) && !onScreen.some((o) => o.text === w));
    const text = pick(fresh.length ? fresh : pool, this.opts.rng);
    const x = 0.05 + this.opts.rng() * Math.max(0.05, 0.85 - text.length * 0.03);
    this.state.words.push({ id: this.nextId++, text, x, y: 0 });
  }

  step(dtMs: number): void {
    const s = this.state;
    if (s.status !== 'running') return;
    s.elapsedMs += dtMs;
    this.spawnIn -= dtMs;
    while (this.spawnIn <= 0) { this.spawn(); this.spawnIn += this.spawnInterval(); }
    const dy = (this.speed() * dtMs) / 1000;
    for (const w of s.words) w.y += dy;
    const landed = s.words.filter((w) => w.y >= 1);
    if (landed.length) {
      s.words = s.words.filter((w) => w.y < 1);
      for (const w of landed) { if (w.id === s.targetId) { s.targetId = null; s.typed = 0; } s.lives--; s.combo = 0; }
      if (s.lives <= 0) s.status = 'over';
    }
  }

  private clear(w: FallingWord): void {
    const s = this.state;
    s.score += Math.round(w.text.length * 10 * (1 + 0.1 * Math.min(s.combo, 10)));
    s.combo++; s.maxCombo = Math.max(s.maxCombo, s.combo);
    s.wordsCleared++;
    if (s.mode === 'falling') s.level = 1 + Math.floor(s.wordsCleared / 8);
    s.words = s.words.filter((x) => x.id !== w.id);
    s.targetId = null; s.typed = 0;
  }

  type(ch: string): 'hit' | 'miss' | 'clear' | 'none' {
    const s = this.state;
    if (s.status !== 'running' || ch.length !== 1) return 'none';
    s.keystrokes++;
    const lower = ch.toLowerCase();
    if (s.targetId === null) {
      const cands = s.words.filter((w) => w.text[0]!.toLowerCase() === lower).sort((a, b) => b.y - a.y);
      const w = cands[0];
      if (!w) { s.mistakes++; s.combo = 0; return 'miss'; }
      s.targetId = w.id; s.typed = 1;
      if (w.text.length === 1) { this.clear(w); return 'clear'; }
      return 'hit';
    }
    const w = s.words.find((x) => x.id === s.targetId)!;
    if (w.text[s.typed]!.toLowerCase() === lower) {
      s.typed++;
      if (s.typed >= w.text.length) { this.clear(w); return 'clear'; }
      return 'hit';
    }
    s.mistakes++; s.combo = 0;
    return 'miss';
  }
}
