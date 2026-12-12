import type { LearnerModel } from '../model/learner.ts';

export interface PlanBlock { kind: string; title: string; minutes: number; items: string[]; why: string[] }
export interface CoursePlan { blocks: PlanBlock[]; totalMinutes: number; dailyMinutes: number; days: number; note: string }

const nm = (id: string) => id.slice(id.indexOf(':') + 1);

/**
 * First-pass course preview built from the learner model (Stage 4 replaces it with the full session planner
 * and skill graph). Every block carries the data behind it ("why").
 */
export function proposePlan(model: LearnerModel, accuracy: number, consistency: number, dailyMinutes = 15): CoursePlan {
  const blocks: PlanBlock[] = [];
  const why = (id: string) => model.explain(id)?.lines.slice(0, 2) ?? [];
  const weak = (cats: string[], n: number) => model.weaknesses({ limit: n, cats, minN: 3 }).filter((w) => w.score > 0);

  const keys = weak(['key'], 4);
  if (keys.length) blocks.push({ kind: 'finger-drill', title: `Key drill: ${keys.map((k) => `“${nm(k.id)}”`).join(', ')}`, minutes: 5, items: keys.map((k) => k.id), why: keys.flatMap((k) => why(k.id).slice(0, 1)) });

  const slowFingers = model.patterns().filter((p) => p.id.startsWith('slow:') || p.id.startsWith('fr:') || p.id.startsWith('finger:')).slice(0, 2);
  for (const p of slowFingers) blocks.push({ kind: 'finger-drill', title: `Finger work: ${p.name}`, minutes: 4, items: [p.id], why: [p.detail] });

  const pairs = weak(['bigram', 'trigram'], 4);
  if (pairs.length) blocks.push({ kind: 'bigram-drill', title: `Letter-pair drill: ${pairs.map((k) => nm(k.id)).join(', ')}`, minutes: 4, items: pairs.map((k) => k.id), why: pairs.flatMap((k) => why(k.id).slice(0, 1)) });

  const sym = weak(['shift', 'punct', 'number'], 3);
  if (sym.length) blocks.push({ kind: 'symbols', title: 'Capitals, punctuation and numbers', minutes: 4, items: sym.map((k) => k.id), why: sym.flatMap((k) => why(k.id).slice(0, 1)) });

  const words = weak(['word'], 3);
  if (words.length) blocks.push({ kind: 'words', title: `Word practice: ${words.map((k) => nm(k.id)).join(', ')}`, minutes: 3, items: words.map((k) => k.id), why: words.flatMap((k) => why(k.id).slice(0, 1)) });

  if (accuracy < 0.93) blocks.push({ kind: 'accuracy-drill', title: 'Accuracy block (speed locked)', minutes: 5, items: [], why: [`Your accuracy is ${(accuracy * 100).toFixed(1)}%; the goal zone is 90–95% while pushing speed, so slow down first.`] });
  else if (consistency < 55) blocks.push({ kind: 'rhythm-drill', title: 'Rhythm drill', minutes: 4, items: [], why: [`Your timing steadiness scored ${consistency}/100; an even rhythm is the fastest route to higher speed.`] });
  else blocks.push({ kind: 'speed-drill', title: 'Speed push', minutes: 4, items: [], why: [`Your accuracy is solid (${(accuracy * 100).toFixed(1)}%), so there is room to push the pace.`] });

  blocks.push({ kind: 'real-text', title: 'Real-text practice', minutes: 5, items: [], why: ['Mixes everything into natural sentences so skills transfer to real typing.'] });

  const total = blocks.reduce((s, b) => s + b.minutes, 0);
  return {
    blocks, totalMinutes: total, dailyMinutes, days: Math.max(1, Math.ceil(total / dailyMinutes)),
    note: 'A first-pass preview. The daily planner re-plans after every exercise from the latest data (arrives in Stage 4).',
  };
}
