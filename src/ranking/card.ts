/** Shareable result cards, drawn to a canvas on the device. No server, no network. */
export interface Ctx2D {
  fillStyle: string | { addColorStop: (o: number, c: string) => void }; strokeStyle: string; lineWidth: number; font: string; textAlign: string; textBaseline: string; globalAlpha: number;
  fillRect(x: number, y: number, w: number, h: number): void; beginPath(): void; moveTo(x: number, y: number): void; lineTo(x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void; arc(x: number, y: number, r: number, a0: number, a1: number): void;
  closePath(): void; fill(): void; stroke(): void; fillText(t: string, x: number, y: number, maxW?: number): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): { addColorStop: (o: number, c: string) => void };
}
export interface CardData {
  heading: string; subtitle: string; big: string; bigLabel: string;
  tier: string; rating: string; stats: { label: string; value: string }[]; footer: string; theme: 'dark' | 'light';
}
export const CARD_W = 1200, CARD_H = 630;
const PAL = {
  dark: { bg0: '#1B2738', bg1: '#27374D', glow: '#526D82', panel: '#2d3f57', ink: '#DDE6ED', dim: '#9DB2BF', chip: '#526D82', chipInk: '#DDE6ED' },
  light: { bg0: '#DDE6ED', bg1: '#B9CAD6', glow: '#9DB2BF', panel: '#eef3f6', ink: '#27374D', dim: '#526D82', chip: '#27374D', chipInk: '#DDE6ED' },
};

function round(c: Ctx2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath(); c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r); c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h); c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r); c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
}
const FONT = '"Inter", "Segoe UI", system-ui, sans-serif';

export function drawCard(c: Ctx2D, d: CardData, w = CARD_W, h = CARD_H): void {
  const p = PAL[d.theme];
  const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, p.bg0); g.addColorStop(1, p.bg1);
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  c.globalAlpha = 0.35; c.fillStyle = p.glow; c.beginPath(); c.arc(w * 0.9, h * 0.05, 280, 0, Math.PI * 2); c.closePath(); c.fill(); c.globalAlpha = 1;

  c.fillStyle = p.panel; round(c, 48, 48, w - 96, h - 96, 36); c.fill();
  c.textBaseline = 'alphabetic';

  // brand
  c.fillStyle = '#526D82'; round(c, 92, 92, 52, 52, 14); c.fill();
  c.fillStyle = '#DDE6ED'; c.font = `800 30px ${FONT}`; c.textAlign = 'center'; c.fillText('T', 118, 130);
  c.fillStyle = p.ink; c.font = `700 30px ${FONT}`; c.textAlign = 'left'; c.fillText('TypeForge', 160, 130);
  c.fillStyle = p.dim; c.font = `500 24px ${FONT}`; c.textAlign = 'right'; c.fillText(d.subtitle, w - 92, 130);

  // headline + big number
  c.fillStyle = p.dim; c.font = `700 26px ${FONT}`; c.textAlign = 'left'; c.fillText(d.heading.toUpperCase(), 92, 235);
  c.fillStyle = p.ink; c.font = `800 190px ${FONT}`; c.fillText(d.big, 88, 405, 520);
  c.fillStyle = p.dim; c.font = `600 34px ${FONT}`; c.fillText(d.bigLabel, 96, 455);

  // tier chip
  c.fillStyle = p.chip; round(c, w - 92 - 360, 190, 360, 140, 28); c.fill();
  c.fillStyle = p.chipInk; c.textAlign = 'center'; c.font = `700 40px ${FONT}`; c.fillText(d.tier, w - 92 - 180, 255, 330);
  c.font = `500 28px ${FONT}`; c.globalAlpha = 0.85; c.fillText(d.rating, w - 92 - 180, 302, 330); c.globalAlpha = 1;

  // stats
  const n = Math.max(1, d.stats.length), gap = 20, bw = (w - 184 - gap * (n - 1)) / n;
  d.stats.forEach((s, i) => {
    const x = 92 + i * (bw + gap);
    c.fillStyle = p.bg1; c.globalAlpha = d.theme === 'dark' ? 0.55 : 0.2; round(c, x, 485, bw, 82, 20); c.fill(); c.globalAlpha = 1;
    c.fillStyle = p.dim; c.font = `600 20px ${FONT}`; c.textAlign = 'left'; c.fillText(s.label.toUpperCase(), x + 22, 515, bw - 30);
    c.fillStyle = p.ink; c.font = `700 32px ${FONT}`; c.fillText(s.value, x + 22, 551, bw - 30);
  });
  c.fillStyle = p.dim; c.font = `500 18px ${FONT}`; c.textAlign = 'right'; c.fillText(d.footer, w - 92, 600);
}

/* ---------------- what goes on each kind of card ---------------- */
import { levelName } from './rating.ts';
import { dayKey, streakCount, type RankingState } from './state.ts';
import type { SessionRecordLike } from './types.ts';

export type CardKind = 'rank' | 'best' | 'latest';
export function cardData(kind: CardKind, o: { name: string; state: RankingState; latest?: SessionRecordLike | null; theme: 'dark' | 'light'; now: number }): CardData {
  const s = o.state;
  const date = new Date(o.now).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const base = { subtitle: `${o.name} · ${date}`, tier: s.initialised ? levelName(s.level) : 'Unranked', rating: s.initialised ? `Rating ${Math.round(s.rating)}` : 'Not rated yet', footer: 'TypeForge · all data stays on this device', theme: o.theme };
  const streak = streakCount(s.days, dayKey(o.now));
  const pct = (v: number | undefined) => (v === undefined ? '—' : `${(v * 100).toFixed(1)}%`);
  if (kind === 'rank') return { ...base, heading: 'Rank card', big: s.initialised ? String(Math.round(s.rating)) : '—', bigLabel: 'RATING', stats: [{ label: 'Best speed', value: s.pbs.netWpm ? `${Math.round(s.pbs.netWpm.value)} WPM` : '—' }, { label: 'Best accuracy', value: pct(s.pbs.accuracy?.value) }, { label: 'Streak', value: `${streak} day${streak === 1 ? '' : 's'}` }, { label: 'Exercises', value: String(s.sessions) }] };
  if (kind === 'best') return { ...base, heading: 'Personal best', big: s.pbs.netWpm ? String(Math.round(s.pbs.netWpm.value)) : '—', bigLabel: 'WPM', stats: [{ label: 'Effective', value: s.pbs.effectiveWpm ? `${Math.round(s.pbs.effectiveWpm.value)} WPM` : '—' }, { label: 'Accuracy', value: pct(s.pbs.accuracy?.value) }, { label: 'Burst', value: s.pbs.burstWpm ? `${Math.round(s.pbs.burstWpm.value)} WPM` : '—' }, { label: 'Clean run', value: s.pbs.longestRun ? `${Math.round(s.pbs.longestRun.value)} keys` : '—' }] };
  const m = o.latest?.metrics;
  return { ...base, heading: 'Latest result', big: m ? String(Math.round(m.netWpm)) : '—', bigLabel: 'WPM', stats: [{ label: 'Accuracy', value: m ? `${(m.rawAccuracy * 100).toFixed(1)}%` : '—' }, { label: 'Effective', value: m ? `${Math.round(m.effectiveWpm)} WPM` : '—' }, { label: 'Consistency', value: m ? `${m.consistency}/100` : '—' }] };
}
