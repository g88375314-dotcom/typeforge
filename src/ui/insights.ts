import type { LearnerModel } from '../model/learner.ts';
import { isMastered } from '../model/bkt.ts';

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

/** "What TypeForge learned" panel: weakest items (with the data behind each), named patterns, mastery, reviews due. */
export function renderInsights(model: LearnerModel, profileName: string, note?: string): HTMLElement {
  const box = h('section', 'insights');
  box.append(h('h3', '', 'What TypeForge learned'));
  box.append(h('p', 'sub', `Profile “${profileName}” · ${model.sessions} session${model.sessions === 1 ? '' : 's'} · ${model.keystrokes} keystrokes analysed`));
  if (note) box.append(h('p', 'note', note));

  if (model.sessions < 3) {
    box.append(h('p', '', 'Still calibrating. After about three sessions the model has enough evidence to rank your weak spots with confidence.'));
  }

  const base = model.baselineMs();
  box.append(h('p', '', `Your steady key-to-key time is about ${Math.round(base)} ms (≈ ${Math.round(12000 / base)} WPM pace).`));

  const weak = model.weaknesses({ limit: 5, minN: 4 });
  if (weak.length) {
    box.append(h('h4', '', 'Costliest weak spots'));
    const ul = h('ul', 'weak');
    for (const w of weak) {
      const ex = model.explain(w.id);
      if (!ex) continue;
      const li = h('li');
      const d = h('details');
      d.append(h('summary', '', `${ex.title} — about ${Math.round(w.score)} ms lost per 1000 characters`));
      const inner = h('ul', 'why');
      ex.lines.forEach((l) => inner.append(h('li', '', l)));
      d.append(h('p', 'whyhead', 'Why this one?'), inner);
      li.append(d);
      ul.append(li);
    }
    box.append(ul);
  }

  const pats = model.patterns().slice(0, 4);
  if (pats.length) {
    box.append(h('h4', '', 'Patterns spotted'));
    const ul = h('ul', 'pat');
    pats.forEach((p) => { const li = h('li'); li.append(h('b', '', p.name), h('span', '', ` — ${p.detail}`)); ul.append(li); });
    box.append(ul);
  }

  let mastered = 0;
  for (const it of model.items.values()) if (it.cat === 'key' && isMastered(it.pL)) mastered++;
  const due = model.due().length;
  box.append(h('p', 'sub', `Keys mastered: ${mastered} · Items due for review: ${due}`));
  return box;
}
