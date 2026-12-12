/**
 * Keyboard sound synthesis (pure DSP, no Web Audio needed, so it is deterministic and testable).
 * Each key sound is built from physically-motivated layers: a short filtered-noise "click" (the switch contact),
 * damped low sines (the case/plate "thock") and faint high resonances (the plate ping). Six slightly different
 * variants per sound are pre-rendered; playback adds tiny random pitch/gain so no two strokes are identical.
 */
export type SoundProfile = 'mechanical' | 'thock' | 'typewriter' | 'soft' | 'off';
export type SoundKind = 'letter' | 'space' | 'enter' | 'backspace' | 'error' | 'up' | 'bell' | 'tick' | 'tickAccent';
export const SOUND_PROFILES: { id: SoundProfile; name: string; blurb: string }[] = [
  { id: 'thock', name: 'Thock', blurb: 'Deep, creamy, rounded. Easy on the ears.' },
  { id: 'mechanical', name: 'Mechanical', blurb: 'Crisp, clicky and bright.' },
  { id: 'typewriter', name: 'Typewriter', blurb: 'Heavy metal strike with a bell when you finish.' },
  { id: 'soft', name: 'Soft', blurb: 'Quiet and subtle, like a laptop keyboard.' },
  { id: 'off', name: 'Off', blurb: 'No typing sounds.' },
];
export const VARIANTS = 6;
export const SOUND_KINDS: SoundKind[] = ['letter', 'space', 'enter', 'backspace', 'error', 'up', 'bell', 'tick', 'tickAccent'];

type Rng = () => number;
const mulberry32 = (seed: number): Rng => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const jit = (rng: Rng, amount: number) => 1 + (rng() * 2 - 1) * amount;

/* ---------------- filters (RBJ biquads) ---------------- */
function biquad(x: Float32Array, type: 'bp' | 'hp' | 'lp', fc: number, q: number, sr: number): Float32Array {
  const w0 = (2 * Math.PI * Math.min(fc, sr * 0.45)) / sr, cos = Math.cos(w0), alpha = Math.sin(w0) / (2 * q);
  let b0: number, b1: number, b2: number;
  if (type === 'bp') { b0 = alpha; b1 = 0; b2 = -alpha; }
  else if (type === 'hp') { b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0; }
  else { b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0; }
  const a0 = 1 + alpha, a1 = -2 * cos, a2 = 1 - alpha;
  const out = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i]! + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]!; y2 = y1; y1 = y; out[i] = y;
  }
  return out;
}

/* ---------------- layers ---------------- */
type Layer =
  | { t: 'noise'; tau: number; gain: number; delay?: number; bp?: [number, number]; hp?: number; lp?: number }
  | { t: 'sine'; f: number; tau: number; gain: number; delay?: number; drop?: number };
interface Spec { dur: number; peak: number; layers: Layer[] }

function render(spec: Spec, sr: number, rng: Rng): Float32Array {
  const n = Math.floor(spec.dur * sr);
  const out = new Float32Array(n);
  for (const L of spec.layers) {
    const d0 = Math.floor((L.delay ?? 0) * sr);
    const len = Math.max(0, n - d0);
    if (L.t === 'noise') {
      let x: Float32Array = new Float32Array(len);
      for (let i = 0; i < len; i++) x[i] = rng() * 2 - 1;
      if (L.hp) x = biquad(x, 'hp', L.hp, 0.707, sr);
      if (L.bp) x = biquad(x, 'bp', L.bp[0], L.bp[1], sr);
      if (L.lp) x = biquad(x, 'lp', L.lp, 0.707, sr);
      for (let i = 0; i < len; i++) { const t = i / sr; out[d0 + i]! += x[i]! * L.gain * Math.exp(-t / L.tau) * Math.min(1, t / 0.00015); }
    } else {
      let phase = rng() * 0.0;                       // start at zero phase: no pop
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const f = L.f * (1 + (L.drop ?? 0) * Math.exp(-t / 0.015));
        phase += (2 * Math.PI * f) / sr;
        out[d0 + i]! += Math.sin(phase) * L.gain * Math.exp(-t / L.tau) * Math.min(1, t / 0.0005);
      }
    }
  }
  // remove DC, gently saturate (adds warmth, prevents overs), normalise, fade the tail
  let mean = 0; for (let i = 0; i < n; i++) mean += out[i]!; mean /= n || 1;
  let peak = 1e-9;
  for (let i = 0; i < n; i++) { const v = Math.tanh(1.3 * (out[i]! - mean)); out[i] = v; peak = Math.max(peak, Math.abs(v)); }
  const fade = Math.floor(Math.min(0.06, Math.max(0.004, spec.dur * 0.08)) * sr);
  for (let i = 0; i < n; i++) { let v = (out[i]! / peak) * spec.peak; if (i > n - fade) v *= (n - i) / fade; out[i] = v; }
  return out;
}

/* ---------------- per-profile voicing ---------------- */
interface Voice { click: { f: number; q: number; tau: number; gain: number }; click2?: { f: number; delay: number; gain: number }; body: [f: number, tau: number, gain: number][]; ping: [number, number, number][]; dur: number; peak: number; drop: number }
const VOICE: Record<Exclude<SoundProfile, 'off'>, Voice> = {
  mechanical: { click: { f: 3800, q: 1.6, tau: 0.004, gain: 0.9 }, click2: { f: 2600, delay: 0.006, gain: 0.35 }, body: [[220, 0.035, 0.55], [410, 0.022, 0.3]], ping: [[2900, 0.014, 0.12], [4100, 0.01, 0.08]], dur: 0.14, peak: 0.56, drop: 0.08 },
  thock: { click: { f: 1800, q: 1.0, tau: 0.003, gain: 0.45 }, body: [[150, 0.055, 0.9], [290, 0.04, 0.5], [580, 0.025, 0.2]], ping: [[1500, 0.01, 0.08]], dur: 0.16, peak: 0.5, drop: 0.12 },
  typewriter: { click: { f: 1200, q: 0.8, tau: 0.006, gain: 0.9 }, click2: { f: 4200, delay: 0.007, gain: 0.4 }, body: [[130, 0.045, 0.5]], ping: [[1900, 0.03, 0.3], [3300, 0.018, 0.2]], dur: 0.17, peak: 0.56, drop: 0.05 },
  soft: { click: { f: 1400, q: 0.7, tau: 0.005, gain: 0.35 }, body: [[170, 0.03, 0.45]], ping: [], dur: 0.1, peak: 0.25, drop: 0.06 },
};
const KIND_SHAPE: Partial<Record<SoundKind, { pitch: number; tau: number; click: number; peak: number; dur: number; ping: number; pingF: number }>> = {
  letter: { pitch: 1, tau: 1, click: 1, peak: 1, dur: 1, ping: 1, pingF: 1 },
  space: { pitch: 0.62, tau: 1.5, click: 0.7, peak: 1.08, dur: 1.35, ping: 0.4, pingF: 0.8 },
  enter: { pitch: 0.72, tau: 1.35, click: 0.85, peak: 1.08, dur: 1.4, ping: 0.5, pingF: 0.85 },
  backspace: { pitch: 1.1, tau: 0.8, click: 1, peak: 0.95, dur: 0.9, ping: 1, pingF: 1 },
};

function keySpec(profile: Exclude<SoundProfile, 'off'>, kind: 'letter' | 'space' | 'enter' | 'backspace', rng: Rng): Spec {
  const v = VOICE[profile], k = KIND_SHAPE[kind]!;
  const pj = jit(rng, 0.04) * k.pitch, tj = jit(rng, 0.1) * k.tau;
  const layers: Layer[] = [
    { t: 'noise', hp: 700, bp: [v.click.f * jit(rng, 0.08), v.click.q], tau: v.click.tau * jit(rng, 0.1), gain: v.click.gain * k.click * jit(rng, 0.08) },
    ...v.body.map(([f, tau, g]): Layer => ({ t: 'sine', f: f * pj, tau: tau * tj, gain: g * jit(rng, 0.08), drop: v.drop })),
    ...v.ping.map(([f, tau, g]): Layer => ({ t: 'sine', f: f * k.pingF * jit(rng, 0.03), tau, gain: g * k.ping * jit(rng, 0.15), delay: 0.0003 })),
  ];
  if (v.click2) layers.push({ t: 'noise', hp: 900, bp: [v.click2.f * k.pingF * jit(rng, 0.08), 1.2], tau: 0.003, gain: v.click2.gain * k.ping * jit(rng, 0.15), delay: v.click2.delay + (rng() - 0.5) * 0.002 });
  if (kind === 'enter') layers.push({ t: 'noise', hp: 900, bp: [v.click.f * 0.8, 1.2], tau: 0.004, gain: v.click.gain * 0.5, delay: 0.011 });
  return { dur: v.dur * k.dur, peak: v.peak * k.peak, layers };
}

function otherSpec(profile: Exclude<SoundProfile, 'off'>, kind: SoundKind, rng: Rng): Spec {
  switch (kind) {
    case 'error': return { dur: 0.1, peak: 0.22, layers: [{ t: 'sine', f: 110 * jit(rng, 0.05), tau: 0.04, gain: 1, drop: 0.2 }, { t: 'noise', lp: 600, tau: 0.01, gain: 0.5 }] };
    case 'up': return { dur: 0.05, peak: profile === 'soft' ? 0.06 : 0.1, layers: [{ t: 'noise', hp: 900, bp: [2600 * jit(rng, 0.08), 1.2], tau: 0.002, gain: 0.8 }, { t: 'sine', f: 260 * jit(rng, 0.04), tau: 0.01, gain: 0.25 }] };
    case 'bell': return { dur: 1.7, peak: 0.32, layers: [{ t: 'sine', f: 2450, tau: 0.5, gain: 1 }, { t: 'sine', f: 3680, tau: 0.35, gain: 0.45 }, { t: 'sine', f: 6100, tau: 0.18, gain: 0.2 }, { t: 'noise', hp: 3000, bp: [4500, 2], tau: 0.004, gain: 0.3 }] };
    case 'tickAccent': return { dur: 0.05, peak: 0.34, layers: [{ t: 'sine', f: 1500, tau: 0.012, gain: 1 }, { t: 'noise', hp: 1500, bp: [3000, 1.4], tau: 0.002, gain: 0.35 }] };
    default: return { dur: 0.05, peak: 0.26, layers: [{ t: 'sine', f: 1000, tau: 0.012, gain: 1 }, { t: 'noise', hp: 1500, bp: [2600, 1.4], tau: 0.002, gain: 0.3 }] };
  }
}

/** Render one variant of one sound. 'off' yields silence (an empty array). */
export function synthesize(profile: SoundProfile, kind: SoundKind, variant: number, sampleRate: number): Float32Array {
  if (profile === 'off') return new Float32Array(0);
  const rng = mulberry32(hash(`${profile}:${kind}:${variant}`));
  const spec = kind === 'letter' || kind === 'space' || kind === 'enter' || kind === 'backspace' ? keySpec(profile, kind, rng) : otherSpec(profile, kind, rng);
  return render(spec, sampleRate, rng);
}

/** Which sound a key press produces. */
export function kindForKey(key: string): SoundKind | null {
  if (key === 'Backspace') return 'backspace';
  if (key === ' ') return 'space';
  if (key === 'Enter') return 'enter';
  return key.length === 1 ? 'letter' : null;
}
