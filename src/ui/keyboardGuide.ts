import { keyForChar, handOf, type Layout } from '../input/layouts.ts';
import { h } from './dom.ts';

const NS = 'http://www.w3.org/2000/svg';
const U = 44;
const svgEl = (tag: string, attrs: Record<string, string | number> = {}, text?: string): SVGElement => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e as SVGElement;
};
const fingerClass = (f: string) => (f === 'TH' ? 'thumb' : f[1] === '5' ? 'pinky' : f[1] === '4' ? 'ring' : f[1] === '3' ? 'middle' : 'index');
const LABEL: Record<string, string> = { ' ': 'space', '\\n': '↵' };

export const ERGONOMICS_TIPS = [
  'Sit back, with your feet flat on the floor and your back supported.',
  'Keep your wrists straight and floating, not resting on the edge of the desk.',
  'Your elbows should stay near 90 degrees, close to your sides.',
  'Look at the text, not at your hands. The colors will guide you at first.',
  'Relax your shoulders. If they creep up toward your ears, let them drop.',
  'Press keys lightly. Hard hammering tires your hands and slows you down.',
  'Rest your eyes: every 20 minutes, look at something far away for 20 seconds.',
  'Take a short break every half hour and shake out your hands.',
];

/**
 * On-screen keyboard with finger colour guides, a highlight on the next key (and the Shift key when it is needed),
 * and two hands showing which finger to use. Both parts can be switched off.
 */
export class KeyboardGuide {
  readonly el = h('div', 'kbguide');
  private kbHost = h('div', 'kb');
  private handsHost = h('div', 'hands');
  private tip = h('p', 'tip');
  private layout: Layout | null = null;
  private keyEls = new Map<string, SVGElement>();
  private fingerEls = new Map<string, SVGElement>();
  private shiftEls: { L?: SVGElement; R?: SVGElement } = {};
  private lit: SVGElement[] = [];
  private tipIdx = Math.floor(Math.random() * ERGONOMICS_TIPS.length);

  constructor(host: HTMLElement, opts: { keyboard: boolean; hands: boolean }) {
    this.el.append(this.kbHost, this.handsHost, this.tip);
    host.append(this.el);
    this.buildHands();
    this.setVisible(opts);
    this.nextTip();
  }

  setVisible(o: { keyboard: boolean; hands: boolean }): void {
    this.kbHost.hidden = !o.keyboard; this.handsHost.hidden = !o.hands; this.tip.hidden = !(o.keyboard || o.hands);
    this.el.hidden = !(o.keyboard || o.hands);
  }
  nextTip(): void { this.tipIdx = (this.tipIdx + 1) % ERGONOMICS_TIPS.length; this.tip.textContent = `Tip: ${ERGONOMICS_TIPS[this.tipIdx]}`; }

  setLayout(layout: Layout): void {
    if (this.layout === layout) return;
    this.layout = layout;
    this.keyEls.clear(); this.shiftEls = {};
    const maxX = Math.max(...layout.keys.map((k) => k.x + (k.code === 'Space' ? 6 : 1))) + 1.4;
    const rows = layout.script === 'numpad' ? 5 : 5;
    const svg = svgEl('svg', { viewBox: `0 0 ${maxX * U} ${rows * U + 4}`, role: 'img', 'aria-label': 'On-screen keyboard' });
    const addKey = (code: string, x: number, row: number, w: number, label: string, finger: string, cls = '') => {
      const g = svgEl('g', { class: `kkey f-${fingerClass(finger)} ${cls}` });
      g.append(svgEl('rect', { x: x * U + 2, y: row * U + 2, width: w * U - 4, height: U - 4, rx: 7 }), svgEl('text', { x: x * U + (w * U) / 2, y: row * U + U / 2 + 5, 'text-anchor': 'middle' }, label));
      if (code === 'KeyF' || code === 'KeyJ') g.append(svgEl('line', { class: 'bump', x1: x * U + w * U * 0.35, x2: x * U + w * U * 0.65, y1: row * U + U - 9, y2: row * U + U - 9 }));
      svg.append(g);
      return g;
    };
    for (const k of layout.keys) {
      const lbl = LABEL[k.base] ?? (k.base.length === 1 && k.base.toUpperCase() !== k.base ? k.base.toUpperCase() : k.base);
      this.keyEls.set(k.code, addKey(k.code, k.x, k.row, k.code === 'Space' ? 6 : 1, lbl, k.finger));
    }
    if (layout.script !== 'numpad') {
      const row3 = layout.keys.filter((k) => k.row === 3);
      if (row3.length) {
        const first = Math.min(...row3.map((k) => k.x)), last = Math.max(...row3.map((k) => k.x)) + 1;
        this.shiftEls.L = addKey('ShiftLeft', Math.max(0, first - 1.2), 3, 1.15, 'Shift', 'L5', 'mod');
        this.shiftEls.R = addKey('ShiftRight', last + 0.05, 3, 1.6, 'Shift', 'R5', 'mod');
      }
    }
    this.kbHost.replaceChildren(svg);
  }

  private buildHands(): void {
    const svg = svgEl('svg', { viewBox: '0 0 580 150', role: 'img', 'aria-label': 'Hands: the highlighted finger types the next key' });
    // [finger id, x, finger height]; the palm is drawn under the fingers.
    const left: [string, number, number][] = [['L5', 20, 62], ['L4', 62, 82], ['L3', 104, 92], ['L2', 146, 82]];
    const right: [string, number, number][] = [['R2', 340, 82], ['R3', 382, 92], ['R4', 424, 82], ['R5', 466, 62]];
    for (const [hand, fingers, px] of [['L', left, 14], ['R', right, 334]] as const) {
      svg.append(svgEl('rect', { class: 'palm', x: px, y: 86, width: 188, height: 52, rx: 22 }));
      for (const [id, x, hgt] of fingers) {
        const f = svgEl('rect', { class: `fing f-${fingerClass(id)}`, x, y: 96 - hgt + 20, width: 34, height: hgt, rx: 17 });
        this.fingerEls.set(id, f); svg.append(f);
      }
      const th = svgEl('rect', { class: 'fing f-thumb', x: hand === 'L' ? 182 : 358, y: 98, width: 50, height: 26, rx: 13, transform: `rotate(${hand === 'L' ? 18 : -18} ${hand === 'L' ? 207 : 383} 111)` });
      this.fingerEls.set(hand === 'L' ? 'THL' : 'THR', th); svg.append(th);
    }
    this.handsHost.replaceChildren(svg);
  }

  /** Highlight what to press for `ch` (null clears). */
  update(ch: string | null): void {
    for (const e of this.lit) e.classList.remove('next', 'next2');
    this.lit = [];
    if (!this.layout || ch === null) return;
    const def = keyForChar(this.layout, ch);
    if (!def) return;
    const mark = (e: SVGElement | undefined, cls: string) => { if (e) { e.classList.add(cls); this.lit.push(e); } };
    mark(this.keyEls.get(def.key.code), 'next');
    mark(def.key.finger === 'TH' ? this.fingerEls.get('THR') : this.fingerEls.get(def.key.finger), 'next');
    if (def.shift) {
      const hand = handOf(def.key.finger);
      const other = hand === 'L' ? 'R' : 'L';
      mark(this.shiftEls[other], 'next2');
      mark(this.fingerEls.get(`${other}5`), 'next2');
    }
  }
}
