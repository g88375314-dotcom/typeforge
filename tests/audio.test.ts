import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SOUND_KINDS, SOUND_PROFILES, VARIANTS, kindForKey, synthesize, type SoundKind, type SoundProfile } from '../src/audio/synth.ts';
import { DEFAULT_SETTINGS, sanitizePrefs, sanitizeSettings } from '../src/storage/settings.ts';
import { MemoryKV } from '../src/storage/kv.ts';
import { ProfileService } from '../src/storage/profiles.ts';

const SR = 48000;
const PROFILES: SoundProfile[] = ['thock', 'mechanical', 'typewriter', 'soft'];
const peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const energy = (a: Float32Array, from = 0, to = a.length) => { let s = 0; for (let i = from; i < to; i++) s += a[i]! * a[i]!; return s; };
const rms = (a: Float32Array) => Math.sqrt(energy(a) / a.length);
/** Spectral centroid (Hz) of the first 1024 samples, Hann-windowed naive DFT. */
function centroid(a: Float32Array, n = 1024): number {
  let num = 0, den = 0;
  for (let k = 1; k < n / 2; k++) {
    let re = 0, im = 0;
    for (let i = 0; i < Math.min(n, a.length); i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); re += a[i]! * w * Math.cos((2 * Math.PI * k * i) / n); im -= a[i]! * w * Math.sin((2 * Math.PI * k * i) / n); }
    const m = Math.hypot(re, im); num += ((k * SR) / n) * m; den += m;
  }
  return num / den;
}
/** Goertzel magnitude at one frequency. */
function tone(a: Float32Array, f: number): number {
  const w = (2 * Math.PI * f) / SR, c = 2 * Math.cos(w);
  let s1 = 0, s2 = 0;
  for (const x of a) { const s = x + c * s1 - s2; s2 = s1; s1 = s; }
  return Math.sqrt(s1 * s1 + s2 * s2 - c * s1 * s2);
}

test('every sound is finite, never clips, starts near zero and decays to silence', () => {
  for (const p of PROFILES) for (const k of SOUND_KINDS) for (let v = 0; v < VARIANTS; v++) {
    const a = synthesize(p, k, v, SR);
    assert.ok(a.length > 0, `${p}/${k}`);
    assert.ok(a.every(Number.isFinite), `${p}/${k}/${v} has NaN`);
    const pk = peak(a);
    assert.ok(pk <= 0.62 && pk > 0.04, `${p}/${k}/${v} peak ${pk}`);
    assert.ok(Math.abs(a[0]!) < 0.08 * pk + 1e-6, `${p}/${k}/${v} starts with a pop: ${a[0]}`);
    assert.ok(Math.abs(a[a.length - 1]!) < 0.01 * pk + 1e-6, `${p}/${k}/${v} ends abruptly`);
    const tail = energy(a, Math.floor(a.length * 0.85)) / energy(a);
    assert.ok(tail < 0.02, `${p}/${k}/${v} tail energy ${tail}`);
  }
});

test('rendering is deterministic, and the variants really differ', () => {
  const a = synthesize('mechanical', 'letter', 2, SR), b = synthesize('mechanical', 'letter', 2, SR);
  assert.deepEqual(Array.from(a.slice(0, 200)), Array.from(b.slice(0, 200)));
  for (let v = 0; v < VARIANTS; v++) {
    if (v === 2) continue;
    const c = synthesize('mechanical', 'letter', v, SR);
    const n = Math.min(a.length, c.length);
    let d = 0; for (let i = 0; i < n; i++) d += (a[i]! - c[i]!) ** 2;
    assert.ok(Math.sqrt(d / n) > 0.01, `variant ${v} is nearly identical`);
  }
});

test('profiles sound the way they are described', () => {
  const c = (p: SoundProfile, k: SoundKind = 'letter') => centroid(synthesize(p, k, 0, SR));
  assert.ok(c('thock') < c('mechanical') * 0.5, `thock ${c('thock')} vs mechanical ${c('mechanical')}`);
  assert.ok(rms(synthesize('soft', 'letter', 0, SR)) < rms(synthesize('mechanical', 'letter', 0, SR)) * 0.75);
  for (const p of PROFILES) assert.ok(c(p, 'space') < c(p, 'letter'), `${p}: space should sit lower than a letter`);
  for (const p of PROFILES) assert.ok(synthesize(p, 'space', 0, SR).length > synthesize(p, 'letter', 0, SR).length, `${p}: space rings longer`);
});

test('typewriter bell rings at its pitch for a long time; ticks are short and distinct', () => {
  const bell = synthesize('typewriter', 'bell', 0, SR);
  assert.ok(bell.length / SR >= 1.5);
  assert.ok(tone(bell, 2450) > tone(bell, 800) * 20);
  const t = synthesize('thock', 'tick', 0, SR), ta = synthesize('thock', 'tickAccent', 0, SR);
  assert.ok(t.length / SR <= 0.06 && tone(t, 1000) > tone(t, 1500) && tone(ta, 1500) > tone(ta, 1000));
});

test("'off' is silent, key-up is much quieter than key-down, the error cue is gentle", () => {
  assert.equal(synthesize('off', 'letter', 0, SR).length, 0);
  assert.ok(peak(synthesize('thock', 'up', 0, SR)) < peak(synthesize('thock', 'letter', 0, SR)) * 0.4);
  assert.ok(peak(synthesize('thock', 'error', 0, SR)) < peak(synthesize('thock', 'letter', 0, SR)) * 0.6);
});

test('works at other sample rates (44.1 kHz) and renders the whole set quickly', () => {
  const a = synthesize('thock', 'letter', 0, 44100);
  assert.ok(Math.abs(a.length / 44100 - 0.16) < 0.002 && a.every(Number.isFinite));
  const t0 = performance.now();
  for (const k of SOUND_KINDS) for (let v = 0; v < VARIANTS; v++) synthesize('thock', k, v, SR);
  const ms = performance.now() - t0;
  assert.ok(ms < 1500, `one profile took ${ms.toFixed(0)} ms`);
});

test('keys map to the right sound kinds; profile list is complete', () => {
  assert.equal(kindForKey('a'), 'letter');
  assert.equal(kindForKey(' '), 'space');
  assert.equal(kindForKey('Enter'), 'enter');
  assert.equal(kindForKey('Backspace'), 'backspace');
  assert.equal(kindForKey('Shift'), null);
  assert.equal(kindForKey('Tab'), null);
  assert.deepEqual(SOUND_PROFILES.map((p) => p.id).sort(), ['mechanical', 'off', 'soft', 'thock', 'typewriter']);
});

test('settings are sanitised: clamped, defaulted and never trusted', () => {
  assert.deepEqual(sanitizeSettings(undefined), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings('garbage'), DEFAULT_SETTINGS);
  const s = sanitizeSettings({ theme: 'neon', sound: { profile: 'laser', volume: 9, keyUp: 'yes', errorCue: true, muted: 1 } });
  assert.equal(s.theme, 'auto');
  assert.equal(s.sound.profile, 'thock');
  assert.equal(s.sound.volume, 1);
  assert.equal(s.sound.keyUp, true);
  assert.equal(s.sound.errorCue, true);
  assert.equal(s.sound.muted, false);
  assert.equal(sanitizeSettings({ sound: { volume: -3 } }).sound.volume, 0);
  const p = sanitizePrefs({ dailyMinutes: 9999, goal: { wpm: -5, accuracy: 7 }, focus: ['numbers', 'bogus', 'numbers', 42] });
  assert.equal(p.dailyMinutes, 120);
  assert.deepEqual(p.goal, { wpm: 5, accuracy: 1 });
  assert.deepEqual(p.focus, ['numbers']);
  assert.equal(sanitizePrefs(null).dailyMinutes, 15);
  assert.equal(sanitizePrefs({ goal: 'fast' }).goal, null);
});

test('settings and plan preferences persist, export/import and delete with the profile', async () => {
  const svc = new ProfileService(new MemoryKV());
  const p = await svc.init();
  assert.deepEqual(await svc.getSettings(), DEFAULT_SETTINGS);
  await svc.saveSettings({ theme: 'dark', sound: { profile: 'mechanical', volume: 0.3, keyUp: false, errorCue: true, muted: false } });
  assert.equal((await svc.getSettings()).sound.profile, 'mechanical');
  assert.equal((await svc.getPlanPrefs(p.id)).dailyMinutes, 15);
  await svc.savePlanPrefs(p.id, { dailyMinutes: 25, goal: { wpm: 60, accuracy: 0.97 }, focus: ['speed'] });

  const dump = JSON.parse(JSON.stringify(await svc.exportAll()));
  const other = new ProfileService(new MemoryKV());
  await other.init();
  await other.importAll(dump);
  assert.equal((await other.getPlanPrefs(p.id)).dailyMinutes, 25);
  assert.deepEqual((await other.getPlanPrefs(p.id)).focus, ['speed']);

  await svc.deleteProfile(p.id);
  assert.equal((await svc.getPlanPrefs(p.id)).dailyMinutes, 15);
});
