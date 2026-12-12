import { h } from './dom.ts';
import { FallingView, type FallingCtx } from './fallingView.ts';
import { RaceView, type RaceCtx } from './raceView.ts';

type Pick = 'ghost' | 'pack' | 'falling' | 'survival';
const ITEMS: { id: Pick; title: string; blurb: string }[] = [
  { id: 'ghost', title: 'Ghost race', blurb: 'Race your own best or last run, or a bot at any speed.' },
  { id: 'pack', title: 'Bot pack', blurb: 'Three bots at once. Finish first with 90%+ accuracy.' },
  { id: 'falling', title: 'Falling Words', blurb: 'Clear the words before they land. Three lives.' },
  { id: 'survival', title: 'Survival', blurb: 'One life and a pace that never stops rising.' },
];

/** The games hub. Games earn XP and count as practice time; they never change your rating. */
export class GamesView {
  private host: HTMLElement;
  private stage = h('div');
  readonly race: RaceView;
  readonly falling: FallingView;

  constructor(host: HTMLElement, race: RaceCtx, falling: Omit<FallingCtx, 'goBack'>) {
    this.host = host;
    this.race = new RaceView(this.stage, race);
    this.falling = new FallingView(this.stage, { ...falling, goBack: () => this.show() });
  }

  leave(): void { this.race.leave(); this.falling.leave(); }

  show(): void {
    this.leave();
    this.stage.replaceChildren();
    this.host.replaceChildren();
    const hero = h('section', 'hero'); hero.append(h('h1', '', 'Games'), h('p', 'sub', 'Practice that feels like play. Games earn XP and count toward your streak, but never change your rating.'));
    const grid = h('div', 'lessons-grid');
    for (const it of ITEMS) {
      const c = h('button', 'lesson-card'); c.type = 'button'; c.append(h('b', '', it.title), h('span', '', it.blurb));
      c.addEventListener('click', () => this.open(it.id));
      grid.append(c);
    }
    this.host.append(hero, grid, this.stage);
  }

  open(p: Pick): void {
    this.leave();
    if (p === 'ghost') void this.race.show();
    else if (p === 'pack') void this.race.show('pack');
    else this.falling.show(p);
    this.stage.scrollIntoView?.();
  }
}
