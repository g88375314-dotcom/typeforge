import { computeGraph, explainNode, nextNode, nodeById, type NodeInfo, type NodeStatus, type Track } from '../curriculum/graph.ts';
import { LESSONS, type LessonType } from '../curriculum/lessons.ts';
import type { LearnerModel } from '../model/learner.ts';
import { btn, h } from './dom.ts';

export interface CourseCtx { getModel: () => LearnerModel; practise: (lesson: LessonType, nodeId: string) => void }

const TRACKS: [Track, string, string][] = [
  ['foundation', 'Foundation', 'Where every typist starts.'],
  ['letters', 'Letters', 'The rest of the alphabet, row by row.'],
  ['extras', 'Capitals, numbers and symbols', 'Everything beyond the letters.'],
  ['fluency', 'Fluency', 'Pairs, words, sentences and rhythm.'],
  ['advanced', 'Advanced', 'Speed, code, blind typing and endurance.'],
];
const LABEL: Record<NodeStatus, string> = { completed: 'Completed', current: 'In progress', recommended: 'Recommended next', available: 'Available', locked: 'Locked', soon: 'Coming later' };
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** The course map: completed, in-progress, recommended-next, locked and coming-later skills, with "why this next?". */
export class CourseView {
  private selected: string | null = null;
  private host: HTMLElement;
  private ctx: CourseCtx;
  constructor(host: HTMLElement, ctx: CourseCtx) { this.host = host; this.ctx = ctx; }

  render(): void {
    const model = this.ctx.getModel();
    const infos = computeGraph(model);
    const next = nextNode(infos);
    if (!this.selected || !nodeById(this.selected)) this.selected = next?.node.id ?? infos[0]!.node.id;
    this.host.replaceChildren();

    const hero = h('section', 'hero');
    hero.append(h('h1', '', 'Your course'));
    const done = infos.filter((i) => i.status === 'completed').length;
    const total = infos.filter((i) => i.status !== 'soon').length;
    hero.append(h('p', 'sub', `${done} of ${total} skills completed. Your path is built from your own results, so it adapts as you improve.`));
    const bar = h('div', 'bar'); const fill = h('div', 'fill'); fill.style.width = pct(total ? done / total : 0); bar.append(fill); hero.append(bar);
    this.host.append(hero);

    if (next) {
      const rec = h('section', 'card accent');
      rec.append(h('span', 'phase-tag', 'Why this next?'), h('h2', '', next.node.name));
      const u = h('ul', 'why'); explainNode(model, infos, next.node.id).forEach((l) => u.append(h('li', '', l))); rec.append(u);
      rec.append(btn('Practise this now', () => this.ctx.practise(next.node.lesson, next.node.id), 'btn primary'));
      this.host.append(rec);
    }

    for (const [track, name, blurb] of TRACKS) {
      const sec = h('section', 'track');
      sec.append(h('h3', 'track-title', name), h('p', 'sub', blurb));
      const grid = h('div', 'nodes');
      for (const i of infos.filter((x) => x.node.track === track)) grid.append(this.nodeButton(i));
      sec.append(grid);
      this.host.append(sec);
    }
    this.host.append(this.detail(infos.find((i) => i.node.id === this.selected)!, infos, model));
  }

  private nodeButton(i: NodeInfo): HTMLElement {
    const b = h('button', `node st-${i.status}`); b.type = 'button';
    b.setAttribute('aria-pressed', String(i.node.id === this.selected));
    const bar = h('div', 'mini'); const f = h('i'); f.style.width = pct(i.status === 'soon' ? 0 : i.mastery); bar.append(f);
    b.append(h('span', 'st-label', LABEL[i.status]), h('b', '', i.node.name), bar);
    b.addEventListener('click', () => { this.selected = i.node.id; this.render(); document.getElementById('node-detail')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' }); });
    return b;
  }

  private detail(i: NodeInfo, infos: NodeInfo[], model: LearnerModel): HTMLElement {
    const d = h('section', 'card node-detail'); d.id = 'node-detail';
    d.append(h('span', `phase-tag st-${i.status}`, LABEL[i.status]), h('h2', '', i.node.name), h('p', 'sub', i.node.blurb));
    const u = h('ul', 'why'); explainNode(model, infos, i.node.id).forEach((l) => u.append(h('li', '', l))); d.append(u);
    if (i.node.prereqs.length) {
      const row = h('div', 'chips');
      row.append(h('span', 'field-label', 'Needs'));
      for (const p of i.node.prereqs) { const done = infos.find((x) => x.node.id === p)?.status === 'completed'; row.append(h('span', done ? 'chip ok' : 'chip', `${done ? '✓ ' : ''}${nodeById(p)?.name ?? p}`)); }
      d.append(row);
    }
    if (i.node.items.length) {
      d.append(h('h4', '', 'Skills in this lesson'));
      const grid = h('div', 'skillgrid');
      for (const id of i.node.items.slice(0, 20)) {
        const it = model.items.get(id);
        const row = h('div', 'skill'); const m = it ? it.pL : 0.25;
        const bar = h('div', 'mini'); const f = h('i'); f.style.width = pct(m); bar.append(f);
        row.append(h('span', '', id.slice(id.indexOf(':') + 1).replace('space', '␣')), bar, h('em', '', it && it.n >= 3 ? pct(m) : 'new'));
        grid.append(row);
      }
      d.append(grid);
    }
    if (i.status === 'soon') d.append(h('p', 'note', i.node.comingSoon ?? ''));
    else d.append(btn(i.status === 'locked' ? 'Practise anyway' : `Practise: ${LESSONS[i.node.lesson].name}`, () => this.ctx.practise(i.node.lesson, i.node.id), i.status === 'locked' ? 'btn' : 'btn primary'));
    if (i.status === 'locked') d.append(h('p', 'sub', 'You can practise any skill early; it just is not what the plan recommends yet.'));
    return d;
  }
}
