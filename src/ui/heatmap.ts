import type { KeyHeat } from '../placement/report.ts';
import { h } from './dom.ts';

const NS = 'http://www.w3.org/2000/svg';
const U = 46;           // key unit in px
const LABEL: Record<string, string> = { ' ': 'space' };

/** SVG keyboard coloured by how each key compares with what is expected for this typist. */
export function renderKeyboardHeat(keys: KeyHeat[]): HTMLElement {
  const wrap = h('figure', 'heat');
  const maxX = Math.max(...keys.map((k) => k.x + k.width)) + 0.2;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${maxX * U} ${5 * U + 4}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Keyboard heat map: green keys are strong, red keys are your weakest');
  for (const k of keys) {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', `hk hk-${k.level}`);
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('x', String(k.x * U + 2)); rect.setAttribute('y', String(k.row * U + 2));
    rect.setAttribute('width', String(k.width * U - 4)); rect.setAttribute('height', String(U - 4)); rect.setAttribute('rx', '7');
    const text = document.createElementNS(NS, 'text');
    text.setAttribute('x', String(k.x * U + (k.width * U) / 2)); text.setAttribute('y', String(k.row * U + U / 2 + 5)); text.setAttribute('text-anchor', 'middle');
    text.textContent = LABEL[k.char] ?? k.char.toUpperCase();
    const title = document.createElementNS(NS, 'title');
    title.textContent = k.n < 3 ? `${LABEL[k.char] ?? k.char}: not enough data yet` : `${LABEL[k.char] ?? k.char}: ${k.ms} ms, ${((k.errRate ?? 0) * 100).toFixed(1)}% errors, ${k.n} presses`;
    g.append(rect, text, title);
    svg.append(g);
  }
  const legend = h('figcaption', 'legend');
  for (const [cls, label] of [['strong', 'Strong'], ['good', 'Good'], ['ok', 'Needs polish'], ['weak', 'Weak'], ['unknown', 'Not enough data']] as const) {
    const s = h('span', 'lg'); const sw = h('i', `sw hk-${cls}`); s.append(sw, document.createTextNode(label)); legend.append(s);
  }
  wrap.append(svg, legend);
  return wrap;
}
