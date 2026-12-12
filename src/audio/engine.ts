import { DEFAULT_SOUND, type SoundSettings } from '../storage/settings.ts';
import { kindForKey, synthesize, SOUND_KINDS, VARIANTS, type SoundKind } from './synth.ts';

export { DEFAULT_SOUND, type SoundSettings };

/**
 * Low-latency key sounds.
 *  - Every sound is pre-rendered into an AudioBuffer (see synth.ts), so a key press only starts a buffer source:
 *    no synthesis, no decoding and no allocation-heavy work on the typing path.
 *  - The AudioContext uses latencyHint 'interactive' (the smallest buffer the device supports).
 *  - Buffers are rendered in small slices between frames so the page never stalls; the common sounds come first.
 *  - Playback is capped at 24 simultaneous voices so fast typing can never overload the mixer.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer[]>();
  private building = 0;
  private settings: SoundSettings = { ...DEFAULT_SOUND };
  private last = new Map<SoundKind, number>();
  private voices = 0;
  private meter: { timer: number; next: number; beat: number; bpm: number; every: number; onBeat?: (n: number) => void } | null = null;

  get supported(): boolean { return typeof window !== 'undefined' && !!(window.AudioContext ?? (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext); }
  get ready(): boolean { return !!this.ctx && this.ctx.state === 'running'; }
  /** Approximate output latency in ms, when the browser reports it. */
  get latencyMs(): number | null { return this.ctx ? Math.round(((this.ctx.baseLatency || 0) + ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency || 0)) * 1000) : null; }

  configure(s: Partial<SoundSettings>): void {
    const prev = this.settings.profile;
    this.settings = { ...this.settings, ...s };
    if (this.master) this.master.gain.value = this.settings.muted ? 0 : Math.min(1, Math.max(0, this.settings.volume)) * 0.9;
    if (this.settings.profile !== prev && this.ctx) this.build();
  }

  /** Call from a user gesture (key press / click). Creates the context, resumes it and starts rendering the buffers. */
  unlock(): void {
    if (!this.supported) return;
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.settings.muted ? 0 : this.settings.volume * 0.9;
      this.master.connect(this.ctx.destination);
      this.build();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private build(): void {
    const ctx = this.ctx;
    const profile = this.settings.profile;
    if (!ctx || profile === 'off') return;
    const token = ++this.building;
    const order: SoundKind[] = ['letter', 'space', 'backspace', 'enter', 'up', 'error', 'tick', 'tickAccent', 'bell'];
    const jobs: [SoundKind, number][] = [];
    for (let v = 0; v < VARIANTS; v++) for (const k of order) if (SOUND_KINDS.includes(k)) jobs.push([k, v]);
    const step = () => {
      if (token !== this.building) return;                 // a newer profile superseded this build
      const t0 = performance.now();
      while (jobs.length && performance.now() - t0 < 6) { // at most ~6 ms of work per slice
        const [kind, v] = jobs.shift()!;
        const data = synthesize(profile, kind, v, ctx.sampleRate);
        if (!data.length) continue;
        const buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
        buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
        const key = `${profile}:${kind}`;
        (this.buffers.get(key) ?? this.buffers.set(key, []).get(key)!).push(buf);
      }
      if (jobs.length) setTimeout(step, 0);
    };
    step();
  }

  private play(kind: SoundKind, gain = 1, when = 0): void {
    const ctx = this.ctx, master = this.master;
    if (!ctx || !master || this.settings.muted || this.settings.profile === 'off' || this.voices >= 24) return;
    const list = this.buffers.get(`${this.settings.profile}:${kind}`);
    if (!list?.length) return;
    // Never repeat the same variant twice in a row.
    let i = Math.floor(Math.random() * list.length);
    if (list.length > 1 && i === this.last.get(kind)) i = (i + 1) % list.length;
    this.last.set(kind, i);
    const src = ctx.createBufferSource();
    src.buffer = list[i]!;
    src.playbackRate.value = 0.97 + Math.random() * 0.06;      // tiny pitch variation: no machine-gun effect
    const g = ctx.createGain();
    g.gain.value = gain * (0.92 + Math.random() * 0.16);
    src.connect(g).connect(master);
    this.voices++;
    src.onended = () => { this.voices--; g.disconnect(); };
    src.start(when || 0);
  }

  keyDown(key: string): void {
    const k = kindForKey(key);
    if (k) this.play(k);
  }
  keyUp(key: string): void { if (this.settings.keyUp && kindForKey(key) && this.settings.profile !== 'typewriter') this.play('up', 0.8); }
  wrongKey(): void { if (this.settings.errorCue) this.play('error', 1); }
  /** Typewriter bell when a text is finished (other profiles stay quiet). */
  finished(): void { if (this.settings.profile === 'typewriter') this.play('bell'); }
  preview(): void { this.unlock(); const t = ['letter', 'letter', 'space', 'letter', 'letter', 'backspace', 'enter'] as SoundKind[]; t.forEach((k, i) => setTimeout(() => this.play(k), i * 150)); }

  /** Sample-accurate metronome using the audio clock with a short look-ahead; onBeat drives the visual pulse. */
  startMetronome(bpm: number, onBeat?: (n: number) => void): void {
    this.unlock();
    this.stopMetronome();
    const ctx = this.ctx;
    if (!ctx) return;
    const m = { timer: 0, next: ctx.currentTime + 0.15, beat: 0, bpm, every: 1, onBeat };
    this.meter = m;
    const tick = () => {
      while (m.next < ctx.currentTime + 0.12) {
        const n = m.beat++;
        this.play(n % 4 === 0 ? 'tickAccent' : 'tick', 1, m.next);
        const delay = Math.max(0, (m.next - ctx.currentTime) * 1000);
        if (m.onBeat) setTimeout(() => m.onBeat?.(n), delay);
        m.next += 60 / m.bpm;
      }
    };
    m.timer = window.setInterval(tick, 25);
    tick();
  }
  stopMetronome(): void { if (this.meter) { window.clearInterval(this.meter.timer); this.meter = null; } }
}

export const sound = new SoundEngine();
