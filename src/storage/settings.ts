import type { SoundProfile } from '../audio/synth.ts';
import { DEFAULT_PREFS, FOCUS_GROUPS, type PlanPrefs } from '../curriculum/planner.ts';

export interface SoundSettings { profile: SoundProfile; volume: number; keyUp: boolean; errorCue: boolean; muted: boolean }
export const DEFAULT_SOUND: SoundSettings = { profile: 'thock', volume: 0.6, keyUp: true, errorCue: false, muted: false };
export type Theme = 'auto' | 'dark' | 'light';
export interface GuideSettings { keyboard: boolean; hands: boolean }
export const DEFAULT_GUIDE: GuideSettings = { keyboard: true, hands: true };
export interface AppSettings { theme: Theme; sound: SoundSettings; guide: GuideSettings }
export const DEFAULT_SETTINGS: AppSettings = { theme: 'auto', sound: DEFAULT_SOUND, guide: DEFAULT_GUIDE };

const PROFILES: SoundProfile[] = ['mechanical', 'thock', 'typewriter', 'soft', 'off'];
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);

/** Anything read from storage or an import file is untrusted: clamp and default every field. */
export function sanitizeSettings(raw: unknown): AppSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const s = (r.sound && typeof r.sound === 'object' ? r.sound : {}) as Record<string, unknown>;
  const gd = (r.guide && typeof r.guide === 'object' ? r.guide : {}) as Record<string, unknown>;
  return {
    guide: { keyboard: bool(gd.keyboard, DEFAULT_GUIDE.keyboard), hands: bool(gd.hands, DEFAULT_GUIDE.hands) },
    theme: r.theme === 'dark' || r.theme === 'light' || r.theme === 'auto' ? r.theme : 'auto',
    sound: {
      profile: PROFILES.includes(s.profile as SoundProfile) ? (s.profile as SoundProfile) : DEFAULT_SOUND.profile,
      volume: num(s.volume, 0, 1, DEFAULT_SOUND.volume), keyUp: bool(s.keyUp, DEFAULT_SOUND.keyUp),
      errorCue: bool(s.errorCue, DEFAULT_SOUND.errorCue), muted: bool(s.muted, DEFAULT_SOUND.muted),
    },
  };
}

export function sanitizePrefs(raw: unknown): PlanPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const g = r.goal && typeof r.goal === 'object' ? (r.goal as Record<string, unknown>) : null;
  return {
    dailyMinutes: Math.round(num(r.dailyMinutes, 5, 120, DEFAULT_PREFS.dailyMinutes)),
    goal: g ? { wpm: Math.round(num(g.wpm, 5, 300, 60)), accuracy: num(g.accuracy, 0.5, 1, 0.97) } : null,
    focus: Array.isArray(r.focus) ? [...new Set(r.focus.filter((f): f is string => typeof f === 'string' && f in FOCUS_GROUPS))] : [],
  };
}
