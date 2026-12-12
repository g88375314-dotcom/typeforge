import { WORDS } from '../data/words.ts';
import { isMastered } from '../model/bkt.ts';
import { BKT_DEFAULT } from '../model/bkt.ts';
import type { LearnerModel } from '../model/learner.ts';
import type { LessonType } from './lessons.ts';

export type Track = 'foundation' | 'letters' | 'extras' | 'fluency' | 'advanced';
export interface SkillNode {
  id: string; name: string; track: Track; blurb: string;
  prereqs: string[]; items: string[]; lesson: LessonType;
  comingSoon?: string;
  /** Absolute speed (WPM at your steady key pace) needed to complete, on top of mastery. */
  minWpm?: number;
}
export type NodeStatus = 'completed' | 'current' | 'recommended' | 'available' | 'locked' | 'soon';
export interface NodeInfo { node: SkillNode; status: NodeStatus; mastery: number; seen: number; total: number; blockedBy: string[] }

const keys = (s: string) => s.split('').map((c) => `key:${c}`);
const w = (list: string[]) => list.map((x) => `word:${x}`);

/** Skill graph in a valid learning order (every prerequisite appears earlier). */
export const GRAPH: SkillNode[] = [
  { id: 'hr-index', name: 'Home row: index fingers', track: 'foundation', blurb: 'F, J, G and H: the anchor keys.', prereqs: [], items: keys('fjgh'), lesson: 'finger-position' },
  { id: 'hr-all', name: 'Home row: all fingers', track: 'foundation', blurb: 'A, S, D, K, L and the semicolon.', prereqs: ['hr-index'], items: [...keys('asdkl'), 'key:;'], lesson: 'finger-position' },
  { id: 'top-index', name: 'Top row: index fingers', track: 'letters', blurb: 'R, T, Y and U.', prereqs: ['hr-all'], items: keys('rtyu'), lesson: 'finger-position' },
  { id: 'top-mid', name: 'Top row: middle and ring', track: 'letters', blurb: 'E, I, W and O.', prereqs: ['hr-all'], items: keys('eiwo'), lesson: 'finger-position' },
  { id: 'top-pinky', name: 'Top row: pinkies', track: 'letters', blurb: 'Q and P.', prereqs: ['top-index', 'top-mid'], items: keys('qp'), lesson: 'finger-position' },
  { id: 'bottom-index', name: 'Bottom row: index fingers', track: 'letters', blurb: 'V, B, N and M.', prereqs: ['hr-all'], items: keys('vbnm'), lesson: 'finger-position' },
  { id: 'bottom-outer', name: 'Bottom row: outer keys', track: 'letters', blurb: 'C, X, Z, comma, period and slash.', prereqs: ['bottom-index'], items: [...keys('cxz'), 'key:,', 'key:.', 'key:/'], lesson: 'finger-position' },
  { id: 'alphabet', name: 'The whole alphabet', track: 'letters', blurb: 'All 26 letters, fluently.', prereqs: ['top-pinky', 'bottom-outer'], items: keys('abcdefghijklmnopqrstuvwxyz'), lesson: 'wordlist' },
  { id: 'capitals', name: 'Capital letters', track: 'extras', blurb: 'Shift with the opposite hand.', prereqs: ['alphabet'], items: ['shift:cap'], lesson: 'sentences' },
  { id: 'punct-basic', name: 'Basic punctuation', track: 'extras', blurb: 'Comma, period, apostrophe, question and exclamation marks.', prereqs: ['capitals'], items: ['punct:,', 'punct:.', "punct:'", 'punct:?', 'punct:!'], lesson: 'symbols' },
  { id: 'punct-adv', name: 'More punctuation', track: 'extras', blurb: 'Semicolon, colon, dash, quotes and brackets.', prereqs: ['punct-basic'], items: ['punct:;', 'punct::', 'punct:-', 'punct:(', 'punct:)', 'punct:"'], lesson: 'symbols' },
  { id: 'numbers-row', name: 'The number row', track: 'extras', blurb: 'Digits 0 to 9 without looking.', prereqs: ['alphabet'], items: '0123456789'.split('').map((d) => `number:${d}`), lesson: 'numbers' },
  { id: 'symbols', name: 'Symbols', track: 'extras', blurb: '@ # $ % & * and friends.', prereqs: ['numbers-row', 'punct-adv'], items: ['shift:sym', 'punct:@', 'punct:#', 'punct:$', 'punct:%', 'punct:&', 'punct:*'], lesson: 'symbols' },
  { id: 'numpad', name: 'Numeric keypad', track: 'extras', blurb: 'Fast number entry on the keypad.', prereqs: ['numbers-row'], items: [], lesson: 'numbers', comingSoon: 'Numpad mode arrives in Stage 6.' },
  { id: 'bigrams', name: 'Common letter pairs', track: 'fluency', blurb: 'TH, HE, IN, ER, AN, RE and more.', prereqs: ['alphabet'], items: ['th', 'he', 'in', 'er', 'an', 're', 'on', 'at', 'en', 'nd', 'ti', 'es'].map((b) => `bigram:${b}`), lesson: 'bigram' },
  { id: 'trigrams', name: 'Common letter triples', track: 'fluency', blurb: 'THE, AND, ING, ION, ENT, FOR.', prereqs: ['bigrams'], items: ['the', 'and', 'ing', 'ion', 'tio', 'ent', 'for'].map((t) => `trigram:${t}`), lesson: 'trigram' },
  { id: 'doubles', name: 'Double letters', track: 'fluency', blurb: 'LL, EE, SS, OO, TT.', prereqs: ['alphabet'], items: ['ll', 'ee', 'ss', 'oo', 'tt'].map((d) => `double:${d}`), lesson: 'wordlist' },
  { id: 'words-100', name: 'The 100 most common words', track: 'fluency', blurb: 'Words you type all day.', prereqs: ['bigrams'], items: w(WORDS.slice(0, 20)), lesson: 'wordlist' },
  { id: 'words-300', name: 'The next 300 words', track: 'fluency', blurb: 'Broaden your vocabulary of muscle memory.', prereqs: ['words-100'], items: w(WORDS.slice(20, 45)), lesson: 'wordlist' },
  { id: 'sentences', name: 'Sentences', track: 'fluency', blurb: 'Natural flow with capitals and punctuation.', prereqs: ['words-100', 'capitals', 'punct-basic'], items: ['scenario:prose'], lesson: 'sentences' },
  { id: 'paragraphs', name: 'Paragraphs', track: 'fluency', blurb: 'Stamina and flow over longer text.', prereqs: ['sentences'], items: [...w(WORDS.slice(45, 65)), 'scenario:prose'], lesson: 'paragraph' },
  { id: 'rhythm', name: 'Rhythm and hand alternation', track: 'fluency', blurb: 'Smooth switching between hands, steady timing.', prereqs: ['words-100'], items: ['hand:alt', 'hand:same'], lesson: 'rhythm' },
  { id: 'speed-build', name: 'Speed building', track: 'advanced', blurb: 'Fast, clean typing of the most frequent letters.', prereqs: ['words-300', 'rhythm'], items: keys('etaoinshrdl'), lesson: 'speed', minWpm: 45 },
  { id: 'code', name: 'Code typing', track: 'advanced', blurb: 'Brackets, operators and identifiers.', prereqs: ['symbols'], items: ['punct:(', 'punct:)', 'punct:{', 'punct:}', 'punct:[', 'punct:]', 'punct:=', 'punct:;', 'punct:"', 'scenario:code'], lesson: 'code' },
  { id: 'blind', name: 'Blind typing', track: 'advanced', blurb: 'Type from memory without reading ahead.', prereqs: ['sentences', 'speed-build'], items: ['scenario:prose'], lesson: 'blind', minWpm: 40 },
  { id: 'endurance', name: 'Endurance', track: 'advanced', blurb: 'Hold your speed and accuracy over long passages.', prereqs: ['paragraphs', 'speed-build'], items: ['scenario:prose', 'scenario:words'], lesson: 'paragraph', minWpm: 50 },
];
export const nodeById = (id: string) => GRAPH.find((n) => n.id === id);

const COMPLETE_MASTERY = 0.85;
const START_MASTERY = 0.4;

function measure(model: LearnerModel, n: SkillNode) {
  let sum = 0, seen = 0;
  for (const id of n.items) {
    const it = model.items.get(id);
    sum += it ? it.pL : BKT_DEFAULT.pInit;
    if (it && it.n >= 3) seen++;
  }
  const total = n.items.length;
  return { mastery: total ? sum / total : 0, seen, total };
}

/** Status of every node: completed / current (started) / recommended (next to start) / available / locked / soon. */
export function computeGraph(model: LearnerModel): NodeInfo[] {
  const info = new Map<string, NodeInfo>();
  const wpm = 12000 / model.baselineMs();
  for (const n of GRAPH) {
    const m = measure(model, n);
    const done = !n.comingSoon && m.total > 0 && m.mastery >= COMPLETE_MASTERY && m.seen / m.total >= 0.75 && wpm >= (n.minWpm ?? 0);
    info.set(n.id, { node: n, status: n.comingSoon ? 'soon' : done ? 'completed' : 'locked', ...m, blockedBy: [] });
  }
  let recommended = false;
  for (const n of GRAPH) {
    const i = info.get(n.id)!;
    if (i.status === 'completed' || i.status === 'soon') continue;
    i.blockedBy = n.prereqs.filter((p) => info.get(p)!.status !== 'completed');
    if (i.blockedBy.length) { i.status = 'locked'; continue; }
    const started = i.seen > 0 || i.mastery >= START_MASTERY + 0.0001;
    if (started) i.status = 'current';
    else if (!recommended) { i.status = 'recommended'; recommended = true; }
    else i.status = 'available';
  }
  // If nothing is in progress and nothing recommended (everything started), the weakest unlocked node leads.
  return GRAPH.map((n) => info.get(n.id)!);
}

/** The node new-material practice should work on: the in-progress node with the lowest mastery, else the recommended one. */
export function nextNode(infos: NodeInfo[]): NodeInfo | null {
  const current = infos.filter((i) => i.status === 'current').sort((a, b) => a.mastery - b.mastery)[0];
  return current ?? infos.find((i) => i.status === 'recommended') ?? null;
}

/** "Why this next?" for a node. */
export function explainNode(model: LearnerModel, infos: NodeInfo[], id: string): string[] {
  const i = infos.find((x) => x.node.id === id);
  if (!i) return [];
  const lines: string[] = [];
  if (i.status === 'soon') return [i.node.comingSoon ?? 'Coming later.'];
  if (i.node.prereqs.length) {
    const done = i.node.prereqs.filter((p) => infos.find((x) => x.node.id === p)?.status === 'completed');
    lines.push(`Prerequisites done: ${done.length} of ${i.node.prereqs.length}${i.blockedBy.length ? ` (still needed: ${i.blockedBy.map((b) => nodeById(b)?.name ?? b).join(', ')})` : ''}.`);
  } else lines.push('No prerequisites: this is where the course starts.');
  lines.push(`Mastery ${(i.mastery * 100).toFixed(0)}% across ${i.total} skills; ${i.seen} of them practised enough to measure.`);
  const weakest = i.node.items.map((x) => model.items.get(x)).filter((x): x is NonNullable<typeof x> => !!x && x.n >= 3).sort((a, b) => a.pL - b.pL)[0];
  if (i.node.minWpm) lines.push(`Also needs a steady pace of about ${i.node.minWpm} WPM (yours: ${(12000 / model.baselineMs()).toFixed(0)}).`);
  if (weakest) lines.push(`Weakest skill here: ${model.explain(weakest.id)?.title ?? weakest.id} (${(weakest.pL * 100).toFixed(0)}% mastered).`);
  else lines.push('No measurements yet. The first exercises will establish your starting point.');
  return lines;
}
export { isMastered };
