import { fingerBreakdown, frameAt, gapSeries, pairStats, replayFrames, sessionKeyHeat, wpmSeries } from '../analytics/session.ts';
import type { Layout } from '../input/layouts.ts';
import { FINGER_NAME } from '../placement/report.ts';
import type { SessionRecordLike } from '../ranking/types.ts';
import { renderGapBars, renderLineChart } from './charts.ts';
import { btn, h } from './dom.ts';
import { renderKeyboardHeat } from './heatmap.ts';

const SPEEDS = [0.5, 1, 2, 4];

/** Everything you can learn from one run: where the mistakes were, pace over time, rhythm, fingers, pairs, and a replay. */
export class AnalysisView {
  private timer = 0;
  private host: HTMLElement;
  constructor(host: HTMLElement) { this.host = host; }

  dispose(): void { window.clearInterval(this.timer); }

  render(rec: SessionRecordLike, layout: Layout): void {
    this.dispose();
    const m = rec.metrics;
    this.host.replaceChildren();
    const box = h('section', 'card analysis');
    box.append(h('h2', '', 'Run analysis'));
    const chips = h('div', 'chips');
    [`${Math.round(m.netWpm)} WPM`, `${(m.rawAccuracy * 100).toFixed(1)}% accurate`, `${m.errors} mistake${m.errors === 1 ? '' : 's'}`, `consistency ${m.consistency}/100`, `${Math.round(m.durationMs / 1000)} s`].forEach((t) => chips.append(h('span', 'chip', t)));
    box.append(chips);

    box.append(h('h3', '', 'Where the mistakes were'), renderKeyboardHeat(sessionKeyHeat(rec.keystrokes, layout)));
    box.append(h('h3', '', 'Speed over time'), renderLineChart(wpmSeries(rec.keystrokes).map((p) => ({ x: p.sec, y: p.wpm })), { label: 'Words per minute over the run', xLabel: 'seconds', yLabel: 'WPM', empty: 'Too short to chart' }));
    box.append(h('h3', '', 'Rhythm'), h('p', 'sub', 'Each bar is the time before a key. Tall bars are hesitations; coral bars are wrong keys.'), renderGapBars(gapSeries(rec.keystrokes)));

    const rows = fingerBreakdown(rec.keystrokes, layout);
    box.append(h('h3', '', 'Fingers'));
    const ft = h('div', 'fingers');
    const slowest = Math.max(1, ...rows.map((r) => r.medianMs ?? 0));
    for (const r of rows) {
      const row = h('div', 'frow'); const track = h('div', 'ftrack'); const fill = h('div', `ffill ${r.accuracy < 0.9 ? 'hk-weak' : r.accuracy < 0.96 ? 'hk-ok' : 'hk-good'}`);
      fill.style.width = `${Math.max(4, Math.round(((r.medianMs ?? 0) / slowest) * 100))}%`; track.append(fill);
      row.append(h('span', 'fname', FINGER_NAME[r.finger] ?? r.finger), track, h('span', 'fnum', `${r.medianMs === null ? '—' : `${Math.round(r.medianMs)} ms`} · ${(r.accuracy * 100).toFixed(0)}% accurate · ${r.n} keys`));
      ft.append(row);
    }
    box.append(ft);

    const pairs = pairStats(rec.keystrokes, rec.expected);
    const two = h('div', 'twocol pairs');
    const list = (title: string, items: { pair: string; n: number; errs: number; medianMs: number | null }[], fmt: (r: { n: number; errs: number; medianMs: number | null }) => string) => {
      const d = h('div'); d.append(h('h3', '', title));
      if (!items.length) d.append(h('p', 'sub', 'None this time.'));
      const ul = h('ul', 'pairlist'); items.forEach((r) => { const li = h('li'); li.append(h('b', 'mono', r.pair), h('span', 'sub', ` ${fmt(r)}`)); ul.append(li); }); d.append(ul); return d;
    };
    two.append(list('Slowest letter pairs', pairs.slowest, (r) => `${Math.round(r.medianMs ?? 0)} ms (${r.n}×)`), list('Most error-prone pairs', pairs.errorProne, (r) => `${r.errs} mistake${r.errs === 1 ? '' : 's'} in ${r.n}`));
    box.append(two);

    box.append(h('h3', '', 'Replay'), this.replay(rec));
    this.host.append(box);
  }

  private replay(rec: SessionRecordLike): HTMLElement {
    const frames = replayFrames(rec.expected, rec.keystrokes, rec.typed.length);
    const duration = frames.length ? frames[frames.length - 1]!.t : 0;
    const wrap = h('div', 'replay');
    const text = h('div', 'text replaytext');
    const spans = [...rec.expected].map((c) => { const s = h('span', 'ch pending', c); if (c === '\n') s.classList.add('nl'); text.append(s); return s; });
    const controls = h('div', 'actions');
    const play = btn('Play', () => toggle());
    const speed = h('select'); speed.setAttribute('aria-label', 'Replay speed');
    SPEEDS.forEach((v) => { const o = h('option', '', `${v}×`); o.value = String(v); o.selected = v === 1; speed.append(o); });
    speed.value = '1';
    const slider = h('input'); slider.type = 'range'; slider.min = '0'; slider.max = String(Math.round(duration)); slider.value = '0'; slider.setAttribute('aria-label', 'Replay position');
    const label = h('span', 'sub', `0.0 / ${(duration / 1000).toFixed(1)} s`);
    controls.append(play, speed, slider, label);
    let pos = 0;
    const draw = () => {
      const f = frameAt(frames, pos);
      spans.forEach((s, i) => { const nl = s.classList.contains('nl') ? ' nl' : ''; s.className = `ch ${i < f.typed.length ? (f.typed[i] === rec.expected[i] ? 'ok' : 'bad') : 'pending'}${nl}`; });
      text.classList.toggle('flash', f.wrong);
      slider.value = String(Math.round(pos)); label.textContent = `${(pos / 1000).toFixed(1)} / ${(duration / 1000).toFixed(1)} s`;
    };
    const stop = () => { window.clearInterval(this.timer); this.timer = 0; play.textContent = pos >= duration ? 'Replay' : 'Play'; };
    const toggle = () => {
      if (this.timer) { stop(); return; }
      if (pos >= duration) pos = 0;
      play.textContent = 'Pause';
      this.timer = window.setInterval(() => { pos = Math.min(duration, pos + 40 * (Number(speed.value) || 1)); draw(); if (pos >= duration) stop(); }, 40);
    };
    slider.addEventListener('input', () => { pos = Number(slider.value); draw(); });
    wrap.append(text, controls);
    draw();
    return wrap;
  }
}
