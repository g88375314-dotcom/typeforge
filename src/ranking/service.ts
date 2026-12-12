import type { LearnerModel } from '../model/learner.ts';
import type { ProfileService } from '../storage/profiles.ts';
import { initFromPlacement, recordGame, recordSession, type GameInput, type RecordResult, type SessionInput } from './engine.ts';
import type { RankingState } from './state.ts';

/** Loads, updates and saves a profile's ranking state. Keeps the current profile cached so the UI never waits. */
export class RankingService {
  private svc: ProfileService;
  private cache = new Map<string, RankingState>();
  constructor(svc: ProfileService) { this.svc = svc; }

  async get(pid: string): Promise<RankingState> {
    let s = this.cache.get(pid);
    if (!s) { s = await this.svc.getRanking(pid); this.cache.set(pid, s); }
    return s;
  }
  async record(pid: string, input: SessionInput, model?: LearnerModel): Promise<RecordResult> {
    const res = recordSession(await this.get(pid), input, { model });
    this.cache.set(pid, res.state);
    await this.svc.saveRanking(pid, res.state);
    return res;
  }
  async game(pid: string, input: GameInput): Promise<RecordResult> {
    const res = recordGame(await this.get(pid), input);
    this.cache.set(pid, res.state);
    await this.svc.saveRanking(pid, res.state);
    return res;
  }
  async placement(pid: string, rating: number, t: number): Promise<RecordResult> {
    const res = initFromPlacement(await this.get(pid), rating, t);
    this.cache.set(pid, res.state);
    await this.svc.saveRanking(pid, res.state);
    return res;
  }
  invalidate(pid?: string): void { if (pid) this.cache.delete(pid); else this.cache.clear(); }
}
