import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryKV } from '../src/storage/kv.ts';
import { ProfileService, SESSION_CAP } from '../src/storage/profiles.ts';
import { LearnerModel } from '../src/model/learner.ts';
import { CORPUS, mulberry32, typeText } from './helpers/sim.ts';

const mkSession = (pid: string, t: number) => {
  const s = typeText(CORPUS[0]!, { baseMs: 200, jitter: 0.1 }, mulberry32(t));
  return { profileId: pid, t, scenario: 'prose', expected: s.expected, typed: s.typed, metrics: s.metrics(), keystrokes: s.keystrokes };
};

test('init creates a default profile and remembers the active one', async () => {
  const svc = new ProfileService(new MemoryKV());
  const p = await svc.init();
  assert.equal(p.name, 'Me');
  const b = await svc.createProfile('Sara');
  await svc.setActive(b.id);
  assert.equal((await svc.init()).id, b.id);
  assert.equal((await svc.listProfiles()).length, 2);
});

test('model and sessions persist per profile; delete profile removes them', async () => {
  const svc = new ProfileService(new MemoryKV());
  const a = await svc.init();
  const m = new LearnerModel(0);
  m.ingestSession(typeText(CORPUS[1]!, { baseMs: 200, jitter: 0.1 }, mulberry32(1)), { now: 1 });
  await svc.saveModel(a.id, m);
  await svc.addSession(mkSession(a.id, 10));
  assert.equal((await svc.loadModel(a.id)).items.size, m.items.size);
  assert.equal((await svc.listSessions(a.id)).length, 1);
  await svc.deleteProfile(a.id);
  assert.equal((await svc.listSessions(a.id)).length, 0);
});

test('session history is capped', async () => {
  const svc = new ProfileService(new MemoryKV());
  const a = await svc.init();
  for (let i = 1; i <= SESSION_CAP + 5; i++) await svc.addSession({ ...mkSession(a.id, i), keystrokes: [] });
  const list = await svc.listSessions(a.id, 1000);
  assert.equal(list.length, SESSION_CAP);
  assert.equal(list[0]!.t, 6);               // oldest five dropped
});

test('export -> import round-trips as new profiles and never overwrites', async () => {
  const svc = new ProfileService(new MemoryKV());
  const a = await svc.init();
  const m = new LearnerModel(0);
  m.ingestSession(typeText(CORPUS[2]!, { baseMs: 200, jitter: 0.1 }, mulberry32(2)), { now: 1 });
  await svc.saveModel(a.id, m);
  await svc.addSession(mkSession(a.id, 20));
  const dump = JSON.parse(JSON.stringify(await svc.exportAll()));

  const other = new ProfileService(new MemoryKV());
  await other.init();
  assert.equal(await other.importAll(dump), 1);
  assert.equal((await other.listProfiles()).length, 2);

  assert.equal(await svc.importAll(dump), 1);                           // same store: id collision
  const names = (await svc.listProfiles()).map((p) => p.name);
  assert.ok(names.includes('Me') && names.includes('Me (imported)'));
});

test('import rejects malformed files before writing anything', async () => {
  const svc = new ProfileService(new MemoryKV());
  await svc.init();
  await assert.rejects(svc.importAll({ format: 'nope' }));
  await assert.rejects(svc.importAll({ format: 'typeforge-export', version: 1, profiles: [{ profile: { id: 'x', name: 'x' }, model: { version: 9 }, sessions: [] }] }));
  assert.equal((await svc.listProfiles()).length, 1);
});

test('deleteEverything wipes all stores', async () => {
  const svc = new ProfileService(new MemoryKV());
  await svc.init();
  await svc.deleteEverything();
  assert.equal((await svc.listProfiles()).length, 0);
});
