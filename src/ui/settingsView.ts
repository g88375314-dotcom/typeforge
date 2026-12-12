import { sound } from '../audio/engine.ts';
import { SOUND_PROFILES } from '../audio/synth.ts';
import type { AppSettings, GuideSettings, SoundSettings, Theme } from '../storage/settings.ts';
import { btn, h } from './dom.ts';

export interface SettingsCtx { get: () => AppSettings; update: (s: AppSettings) => void }

export class SettingsView {
  private host: HTMLElement;
  private ctx: SettingsCtx;
  constructor(host: HTMLElement, ctx: SettingsCtx) { this.host = host; this.ctx = ctx; }

  render(): void {
    const s = this.ctx.get();
    const set = (patch: { theme?: Theme; sound?: Partial<SoundSettings>; guide?: Partial<GuideSettings> }) => {
      const cur = this.ctx.get();                       // always merge into the latest settings, never a stale copy
      this.ctx.update({ theme: patch.theme ?? cur.theme, sound: { ...cur.sound, ...patch.sound }, guide: { ...cur.guide, ...patch.guide } });
    };
    this.host.replaceChildren();
    const hero = h('section', 'hero'); hero.append(h('h1', '', 'Settings')); this.host.append(hero);

    /* appearance */
    const look = h('section', 'card'); look.append(h('h2', '', 'Appearance'));
    const seg = h('div', 'seg'); seg.setAttribute('role', 'radiogroup'); seg.setAttribute('aria-label', 'Theme');
    ([['auto', 'Match my device'], ['dark', 'Dark'], ['light', 'Light']] as [Theme, string][]).forEach(([id, label]) => {
      const b = h('button', 'segbtn', label); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(s.theme === id));
      b.addEventListener('click', () => { set({ theme: id }); this.render(); });
      seg.append(b);
    });
    look.append(seg);
    this.host.append(look);

    /* sound */
    const snd = h('section', 'card'); snd.append(h('h2', '', 'Typing sound'));
    snd.append(h('p', 'sub', 'High-quality key sounds are generated on your device and pre-rendered, so they play the instant you press a key.'));
    const grid = h('div', 'sound-grid');
    for (const p of SOUND_PROFILES) {
      const c = h('button', 'sound-card'); c.type = 'button'; c.setAttribute('aria-pressed', String(s.sound.profile === p.id));
      c.append(h('b', '', p.name), h('span', '', p.blurb));
      c.addEventListener('click', () => { set({ sound: { profile: p.id, muted: false } }); sound.configure({ profile: p.id, muted: false }); this.render(); if (p.id !== 'off') window.setTimeout(() => sound.preview(), 120); });
      grid.append(c);
    }
    snd.append(grid);

    const vol = h('div', 'row');
    const slider = h('input'); slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.value = String(Math.round(s.sound.volume * 100)); slider.setAttribute('aria-label', 'Volume');
    const volLbl = h('span', 'sub', `${slider.value}%`);
    slider.addEventListener('input', () => { volLbl.textContent = `${slider.value}%`; sound.configure({ volume: Number(slider.value) / 100 }); });
    slider.addEventListener('change', () => { set({ sound: { volume: Number(slider.value) / 100 } }); sound.preview(); });
    vol.append(h('label', 'field-label', 'Volume'), slider, volLbl);
    snd.append(vol);

    const toggle = (label: string, on: boolean, fn: (v: boolean) => void) => {
      const row = h('label', 'switchrow'); const cb = h('input'); cb.type = 'checkbox'; cb.checked = on;
      cb.addEventListener('change', () => fn(cb.checked));
      row.append(cb, h('span', '', label)); snd.append(row);
    };
    toggle('Key-release sounds (a soft second click when you lift a key)', s.sound.keyUp, (v) => { set({ sound: { keyUp: v } }); sound.configure({ keyUp: v }); });
    toggle('Gentle cue on a wrong key', s.sound.errorCue, (v) => { set({ sound: { errorCue: v } }); sound.configure({ errorCue: v }); if (v) { sound.unlock(); } });
    toggle('Mute everything', s.sound.muted, (v) => { set({ sound: { muted: v } }); sound.configure({ muted: v }); });

    const test = h('div', 'actions');
    test.append(btn('Play a test sound', () => sound.preview(), 'btn primary'));
    snd.append(test);
    const lat = sound.latencyMs;
    snd.append(h('p', 'sub', !sound.supported ? 'Your browser does not support Web Audio, so sounds are unavailable.' : lat === null ? 'Press a key or play the test sound once; browsers only start audio after you interact.' : `Audio output latency reported by your device: about ${lat} ms.`));
    this.host.append(snd);

    /* typing guide */
    const gd = h('section', 'card'); gd.append(h('h2', '', 'Typing guide'));
    gd.append(h('p', 'sub', 'The on-screen keyboard colours each key by the finger that should press it and lights up the next key. The hands show which finger to use.'));
    const gtoggle = (label: string, on: boolean, fn: (v: boolean) => void) => { const row = h('label', 'switchrow'); const cb = h('input'); cb.type = 'checkbox'; cb.checked = on; cb.addEventListener('change', () => fn(cb.checked)); row.append(cb, h('span', '', label)); gd.append(row); };
    gtoggle('Show the on-screen keyboard', s.guide.keyboard, (v) => set({ guide: { keyboard: v } }));
    gtoggle('Show the hands', s.guide.hands, (v) => set({ guide: { hands: v } }));
    this.host.append(gd);
  }
}
