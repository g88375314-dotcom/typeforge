import { h } from './dom.ts';

const NS = 'http://www.w3.org/2000/svg';
type Attrs = Record<string, string | number>;
const svgEl = (tag: string, attrs: Attrs = {}, text?: string): SVGElement => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e as SVGElement;
};

/** Seven-axis skill radar. Axes without data yet are shown at the centre and labelled "not rated". */
export function renderRadar(axes: { label: string; value: number | null }[]): HTMLElement {
  const wrap = h('figure', 'radar');
  const C = 170, R = 112, n = axes.length;
  const svg = svgEl('svg', { viewBox: `0 0 ${C * 2} ${C * 2}`, role: 'img', 'aria-label': `Skill radar. ${axes.map((a) => `${a.label} ${a.value === null ? 'not rated' : Math.round(a.value)}`).join(', ')}.` });
  const pt = (i: number, r: number): [number, number] => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
  for (const f of [0.25, 0.5, 0.75, 1]) svg.append(svgEl('polygon', { class: 'ring', points: axes.map((_, i) => pt(i, R * f).join(',')).join(' ') }));
  axes.forEach((_, i) => { const [x, y] = pt(i, R); svg.append(svgEl('line', { class: 'spoke', x1: C, y1: C, x2: x, y2: y })); });
  svg.append(svgEl('polygon', { class: 'shape', points: axes.map((a, i) => pt(i, (R * (a.value ?? 0)) / 100).join(',')).join(' ') }));
  axes.forEach((a, i) => {
    const [x, y] = pt(i, (R * (a.value ?? 0)) / 100);
    svg.append(svgEl('circle', { class: a.value === null ? 'dot unrated' : 'dot', cx: x, cy: y, r: 4.5 }));
    const [lx, ly] = pt(i, R + 30);
    const anchor = Math.abs(lx - C) < 8 ? 'middle' : lx > C ? 'start' : 'end';
    svg.append(svgEl('text', { class: 'axis', x: lx, y: ly - 2, 'text-anchor': anchor }, a.label));
    svg.append(svgEl('text', { class: 'axisval', x: lx, y: ly + 14, 'text-anchor': anchor }, a.value === null ? 'not rated' : String(Math.round(a.value))));
  });
  wrap.append(svg);
  return wrap;
}

/** Rating over time with its uncertainty band (rating deviation). */
export function renderSparkline(points: { t: number; rating: number; rd: number }[]): HTMLElement {
  const wrap = h('figure', 'spark');
  const W = 520, H = 150, P = 14;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': points.length ? `Rating history, from ${points[0]!.rating} to ${points[points.length - 1]!.rating}` : 'No rating history yet' });
  if (points.length < 2) { svg.append(svgEl('text', { class: 'axisval', x: W / 2, y: H / 2, 'text-anchor': 'middle' }, 'Your rating history appears after a few exercises')); wrap.append(svg); return wrap; }
  const lo = Math.min(...points.map((p) => p.rating - p.rd)), hi = Math.max(...points.map((p) => p.rating + p.rd));
  const x = (i: number) => P + (i * (W - 2 * P)) / (points.length - 1);
  const y = (v: number) => H - P - ((v - lo) / Math.max(1, hi - lo)) * (H - 2 * P);
  const up = points.map((p, i) => `${x(i)},${y(p.rating + p.rd)}`), down = points.map((p, i) => `${x(i)},${y(p.rating - p.rd)}`).reverse();
  svg.append(svgEl('polygon', { class: 'band', points: [...up, ...down].join(' ') }));
  svg.append(svgEl('polyline', { class: 'line', points: points.map((p, i) => `${x(i)},${y(p.rating)}`).join(' '), fill: 'none' }));
  const last = points[points.length - 1]!;
  svg.append(svgEl('circle', { class: 'dot', cx: x(points.length - 1), cy: y(last.rating), r: 5 }));
  wrap.append(svg);
  return wrap;
}

/** Rank badge: a shield with the tier initial. */
export function renderBadge(initial: string, tierIndex: number): HTMLElement {
  const wrap = h('div', 'badge');
  const svg = svgEl('svg', { viewBox: '0 0 100 112', role: 'img', 'aria-label': `Rank badge ${initial}` });
  svg.append(svgEl('path', { class: `shield t${tierIndex}`, d: 'M50 4 L92 20 V56 C92 82 72 100 50 108 C28 100 8 82 8 56 V20 Z' }));
  svg.append(svgEl('path', { class: 'shine', d: 'M50 12 L84 25 V56 C84 77 68 92 50 99 Z' }));
  svg.append(svgEl('text', { class: 'glyph', x: 50, y: 68, 'text-anchor': 'middle' }, initial));
  wrap.append(svg);
  return wrap;
}

/* ---------------- Stage 6 charts ---------------- */
const fmtDefault = (v: number) => (Math.abs(v) >= 100 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, ''));

/** A simple labelled line chart with a soft area underneath. */
export function renderLineChart(points: { x: number; y: number }[], o: { label: string; xLabel: string; yLabel: string; fmtY?: (v: number) => string; empty?: string }): HTMLElement {
  const wrap = h('figure', 'linechart');
  const W = 560, H = 210, L = 46, B = 34, T = 12, R = 14;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': o.label });
  if (points.length < 2) { svg.append(svgEl('text', { class: 'axisval', x: W / 2, y: H / 2, 'text-anchor': 'middle' }, o.empty ?? 'Not enough data yet')); wrap.append(svg); return wrap; }
  const fy = o.fmtY ?? fmtDefault;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.1; y0 -= pad; y1 += pad;
  const px = (x: number) => L + ((x - x0) / Math.max(1e-9, x1 - x0)) * (W - L - R);
  const py = (y: number) => H - B - ((y - y0) / (y1 - y0)) * (H - B - T);
  for (let i = 0; i <= 3; i++) {
    const v = y0 + ((y1 - y0) * i) / 3;
    svg.append(svgEl('line', { class: 'gl', x1: L, x2: W - R, y1: py(v), y2: py(v) }), svgEl('text', { class: 'axisval', x: L - 6, y: py(v) + 4, 'text-anchor': 'end' }, fy(v)));
  }
  svg.append(svgEl('polygon', { class: 'area', points: `${px(x0)},${H - B} ${points.map((p) => `${px(p.x)},${py(p.y)}`).join(' ')} ${px(x1)},${H - B}` }));
  svg.append(svgEl('polyline', { class: 'line', fill: 'none', points: points.map((p) => `${px(p.x)},${py(p.y)}`).join(' ') }));
  svg.append(svgEl('text', { class: 'axisval', x: L, y: H - 8, 'text-anchor': 'start' }, `${fmtDefault(x0)}`), svgEl('text', { class: 'axisval', x: W - R, y: H - 8, 'text-anchor': 'end' }, `${fmtDefault(x1)} ${o.xLabel}`), svgEl('text', { class: 'axisval', x: 6, y: 11, 'text-anchor': 'start' }, o.yLabel));
  wrap.append(svg);
  return wrap;
}

/** Vertical bars (e.g. minutes per week). */
export function renderBars(data: { label: string; value: number }[], o: { label: string; unit: string }): HTMLElement {
  const wrap = h('figure', 'bars');
  const W = 560, H = 180, B = 26, T = 16;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${o.label}: ${data.map((d) => `${d.label} ${Math.round(d.value)} ${o.unit}`).join(', ')}` });
  const max = Math.max(1, ...data.map((d) => d.value)), bw = (W - 20) / data.length;
  data.forEach((d, i) => {
    const hgt = (d.value / max) * (H - B - T), x = 10 + i * bw;
    svg.append(svgEl('rect', { class: 'bv', x: x + bw * 0.15, y: H - B - hgt, width: bw * 0.7, height: Math.max(1, hgt), rx: 5 }));
    svg.append(svgEl('text', { class: 'axisval', x: x + bw / 2, y: H - 8, 'text-anchor': 'middle' }, d.label));
    if (d.value > 0) svg.append(svgEl('text', { class: 'axis', x: x + bw / 2, y: H - B - hgt - 5, 'text-anchor': 'middle' }, String(Math.round(d.value))));
  });
  wrap.append(svg);
  return wrap;
}

/** The time between keys across a run: tall bars are hesitations, coral bars are wrong keys. */
export function renderGapBars(gaps: { gap: number; ok: boolean }[]): HTMLElement {
  const wrap = h('figure', 'gapbars');
  const W = 560, H = 150, B = 8, T = 8, cap = 600;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Rhythm graph: time between each key press' });
  if (!gaps.length) { svg.append(svgEl('text', { class: 'axisval', x: W / 2, y: H / 2, 'text-anchor': 'middle' }, 'No timing data')); wrap.append(svg); return wrap; }
  const bw = (W - 8) / gaps.length;
  gaps.forEach((g, i) => { const hgt = (Math.min(cap, g.gap) / cap) * (H - B - T); svg.append(svgEl('rect', { class: g.ok ? 'gb' : 'gb bad', x: 4 + i * bw, y: H - B - hgt, width: Math.max(1, bw - 1), height: Math.max(1, hgt) })); });
  wrap.append(svg);
  return wrap;
}

/** GitHub-style practice calendar. */
export function renderCalendar(cols: { key: string; minutes: number; level: number; future: boolean }[][]): HTMLElement {
  const wrap = h('figure', 'calendar');
  const S = 13, G = 3, W = cols.length * (S + G) + 4, H = 7 * (S + G) + 4;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Practice calendar for the last ${cols.length} weeks` });
  cols.forEach((col, c) => col.forEach((cell, r) => {
    if (cell.future) return;
    const rect = svgEl('rect', { class: `cal l${cell.level}`, x: 2 + c * (S + G), y: 2 + r * (S + G), width: S, height: S, rx: 3 });
    rect.append(svgEl('title', {}, `${cell.key}: ${Math.round(cell.minutes)} min`));
    svg.append(rect);
  }));
  wrap.append(svg);
  const legend = h('figcaption', 'legend'); legend.append(document.createTextNode('Less '));
  for (let l = 0; l <= 4; l++) legend.append(h('i', `sw cal l${l}`));
  legend.append(document.createTextNode(' More'));
  wrap.append(legend);
  return wrap;
}
