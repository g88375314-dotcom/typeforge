import type { Keystroke, Metrics } from '../core/types.ts';
import { LearnerModel } from '../model/learner.ts';
import type { PlacementReport } from '../placement/report.ts';
import type { PlanPrefs } from '../curriculum/planner.ts';
import { DEFAULT_PREFS } from '../curriculum/planner.ts';
import { sanitizePrefs, sanitizeSettings, type AppSettings } from './settings.ts';
import { sanitizeRanking, type RankingState } from '../ranking/state.ts';
import { sanitizeLibrary, type LibDoc } from '../library/store.ts';
import type { KV } from './kv.ts';

export interface Profile { id: string; name: string; createdAt: number }
export interface SessionRecord {
  id: string; profileId: string; t: number; scenario: string;
  expected: string; typed: string; metrics: Metrics; keystrokes: Keystroke[];
}
export interface PlacementRecord { t: number; report: PlacementReport }
export interface ExportFile {
  format: 'typeforge-export'; version: 1; exportedAt: number; activeProfile: string | null;
  profiles: { profile: Profile; model: ReturnType<LearnerModel['toJSON']> | null; sessions: SessionRecord[]; layoutId?: string | null; placement?: PlacementRecord | null; plan?: PlanPrefs | null; ranking?: RankingState | null; library?: LibDoc[] }[];
}
export const SESSION_CAP = 300;

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

/** Local profiles, learner models and session history. Nothing here ever touches the network. */
export class ProfileService {
  private kv: KV;
  constructor(kv: KV) { this.kv = kv; }

  async listProfiles(): Promise<Profile[]> {
    return (await this.kv.entries<Profile>('profiles')).map(([, p]) => p).sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Ensures at least one profile exists and returns the active one. */
  async init(): Promise<Profile> {
    let list = await this.listProfiles();
    if (!list.length) { await this.createProfile('Me'); list = await this.listProfiles(); }
    const activeId = await this.kv.get<string>('meta', 'activeProfile');
    const active = list.find((p) => p.id === activeId) ?? list[0]!;
    await this.kv.put('meta', 'activeProfile', active.id);
    return active;
  }

  async createProfile(name: string): Promise<Profile> {
    const clean = name.trim().slice(0, 40) || 'Profile';
    const p: Profile = { id: uid(), name: clean, createdAt: Date.now() };
    await this.kv.put('profiles', p.id, p);
    await this.kv.put('models', p.id, new LearnerModel(p.createdAt).toJSON());
    return p;
  }
  async setActive(id: string) { await this.kv.put('meta', 'activeProfile', id); }

  async deleteProfile(id: string): Promise<void> {
    await this.kv.delete('profiles', id);
    await this.kv.delete('models', id);
    await this.kv.delete('meta', `layout:${id}`);
    await this.kv.delete('meta', `placement:${id}`);
    await this.kv.delete('meta', `plan:${id}`);
    await this.kv.delete('meta', `custom:${id}`);
    await this.kv.delete('meta', `ranking:${id}`);
    await this.kv.delete('meta', `recent:${id}`);
    await this.kv.delete('meta', `library:${id}`);
    for (const [k] of await this.kv.entries('sessions', id + ':')) await this.kv.delete('sessions', k);
  }

  async getLayoutId(id: string): Promise<string | null> { return (await this.kv.get<string>('meta', `layout:${id}`)) ?? null; }
  async setLayoutId(id: string, layoutId: string) { await this.kv.put('meta', `layout:${id}`, layoutId); }
  async getPlacement(id: string): Promise<PlacementRecord | null> { return (await this.kv.get<PlacementRecord>('meta', `placement:${id}`)) ?? null; }
  async savePlacement(id: string, rec: PlacementRecord) { await this.kv.put('meta', `placement:${id}`, rec); }

  async getPlanPrefs(id: string): Promise<PlanPrefs> {
    const raw = await this.kv.get<unknown>('meta', `plan:${id}`);
    return raw ? sanitizePrefs(raw) : { ...DEFAULT_PREFS, focus: [] };
  }
  async savePlanPrefs(id: string, p: PlanPrefs) { await this.kv.put('meta', `plan:${id}`, sanitizePrefs(p)); }
  async getLibrary(id: string): Promise<LibDoc[]> { return sanitizeLibrary(await this.kv.get<unknown>('meta', `library:${id}`)); }
  async saveLibrary(id: string, docs: LibDoc[]) { await this.kv.put('meta', `library:${id}`, sanitizeLibrary(docs)); }
  async getRanking(id: string): Promise<RankingState> { return sanitizeRanking(await this.kv.get<unknown>('meta', `ranking:${id}`)); }
  async saveRanking(id: string, s: RankingState) { await this.kv.put('meta', `ranking:${id}`, s); }
  async listRankings(): Promise<{ id: string; name: string; state: RankingState }[]> {
    const out: { id: string; name: string; state: RankingState }[] = [];
    for (const p of await this.listProfiles()) out.push({ id: p.id, name: p.name, state: await this.getRanking(p.id) });
    return out;
  }
  /** Texts shown recently, newest last. The generator avoids repeating them. */
  async getRecent(id: string): Promise<string[]> { const v = await this.kv.get<unknown>('meta', `recent:${id}`); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(-120) : []; }
  async pushRecent(id: string, text: string) { const cur = await this.getRecent(id); await this.kv.put('meta', `recent:${id}`, [...cur, text.slice(0, 600)].slice(-120)); }
  async getCustomText(id: string): Promise<string> { return (await this.kv.get<string>('meta', `custom:${id}`)) ?? ''; }
  async saveCustomText(id: string, text: string) { await this.kv.put('meta', `custom:${id}`, text.slice(0, 5000)); }
  async getSettings(): Promise<AppSettings> { return sanitizeSettings(await this.kv.get<unknown>('meta', 'settings')); }
  async saveSettings(s: AppSettings) { await this.kv.put('meta', 'settings', sanitizeSettings(s)); }

  async loadModel(id: string): Promise<LearnerModel> {
    const raw = await this.kv.get<unknown>('models', id);
    if (!raw) return new LearnerModel();
    try { return LearnerModel.fromJSON(raw); } catch { return new LearnerModel(); }
  }
  async saveModel(id: string, m: LearnerModel) { await this.kv.put('models', id, m.toJSON()); }

  async addSession(rec: Omit<SessionRecord, 'id'>): Promise<SessionRecord> {
    const full: SessionRecord = { ...rec, id: `${rec.profileId}:${String(rec.t).padStart(15, '0')}:${uid()}` };
    await this.kv.put('sessions', full.id, full);
    const all = await this.kv.entries('sessions', rec.profileId + ':');
    for (const [k] of all.slice(0, Math.max(0, all.length - SESSION_CAP))) await this.kv.delete('sessions', k);
    return full;
  }
  async listSessions(profileId: string, limit = 50): Promise<SessionRecord[]> {
    return (await this.kv.entries<SessionRecord>('sessions', profileId + ':')).map(([, s]) => s).slice(-limit);
  }

  async exportAll(): Promise<ExportFile> {
    const profiles = await this.listProfiles();
    const out: ExportFile['profiles'] = [];
    for (const profile of profiles) {
      const m = await this.kv.get<ReturnType<LearnerModel['toJSON']>>('models', profile.id);
      out.push({
        profile, model: m ?? null, sessions: (await this.kv.entries<SessionRecord>('sessions', profile.id + ':')).map(([, s]) => s),
        layoutId: await this.getLayoutId(profile.id), placement: await this.getPlacement(profile.id),
        plan: await this.kv.get<PlanPrefs>('meta', `plan:${profile.id}`) ?? null,
        ranking: await this.kv.get<RankingState>('meta', `ranking:${profile.id}`) ?? null,
        library: await this.getLibrary(profile.id),
      });
    }
    return { format: 'typeforge-export', version: 1, exportedAt: Date.now(), activeProfile: (await this.kv.get<string>('meta', 'activeProfile')) ?? null, profiles: out };
  }

  /** Imports as NEW profiles (never overwrites existing ones). Validates before writing anything. */
  async importAll(raw: unknown): Promise<number> {
    const f = raw as ExportFile;
    if (!f || f.format !== 'typeforge-export' || f.version !== 1 || !Array.isArray(f.profiles)) throw new Error('This is not a TypeForge export file.');
    for (const e of f.profiles) {
      if (!e?.profile?.id || typeof e.profile.name !== 'string') throw new Error('Export file has a malformed profile.');
      if (e.model) LearnerModel.fromJSON(e.model);                       // throws on corrupt models
      if (!Array.isArray(e.sessions)) throw new Error('Export file has malformed sessions.');
    }
    const existing = new Set((await this.listProfiles()).map((p) => p.id));
    let n = 0;
    for (const e of f.profiles) {
      const id = existing.has(e.profile.id) ? uid() : e.profile.id;
      const name = existing.has(e.profile.id) ? `${e.profile.name} (imported)` : e.profile.name;
      await this.kv.put('profiles', id, { id, name: name.slice(0, 40), createdAt: Number(e.profile.createdAt) || Date.now() } satisfies Profile);
      await this.kv.put('models', id, e.model ?? new LearnerModel().toJSON());
      if (e.layoutId) await this.setLayoutId(id, e.layoutId);
      if (e.placement) await this.savePlacement(id, e.placement);
      if (e.plan) await this.savePlanPrefs(id, sanitizePrefs(e.plan));
      if (e.ranking) await this.saveRanking(id, sanitizeRanking(e.ranking));
      if (e.library) await this.saveLibrary(id, sanitizeLibrary(e.library));
      for (const s of e.sessions) await this.kv.put('sessions', `${id}:${String(s.t).padStart(15, '0')}:${uid()}`, { ...s, profileId: id });
      n++;
    }
    return n;
  }

  async deleteEverything(): Promise<void> { await this.kv.clearAll(); }
}
