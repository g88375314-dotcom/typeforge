import { calendarGrid, dailySeries, forecast, weeklyMinutes, weeklySummary, type WeekStats } from '../analytics/longterm.ts';
import type { Layout } from '../input/layouts.ts';
import { levelFloor, levelName } from '../ranking/rating.ts';
import { dayKey, type RankingState } from '../ranking/state.ts';
import type { SessionRecordLike } from '../ranking/types.ts';
import type { Profile } from '../storage/profiles.ts';
import { AnalysisView } from './analysisView.ts';
import { renderBars, renderCalendar, renderLineChart } from './charts.ts';
import { btn, h } from './dom.ts';

export interface InsightsCtx {
  getProfile: () => Profile; getState: () => Promise<RankingState>; getDailyGoal: () => number;
  listSessions: () => Promise<(SessionRecordLike & { id?: string })[]>; getLayout: () => Layout;
}
const delta = (a: number, b: number, unit: string) => { const d = a - b; return Math.abs(d) < 0.05 ? 'same as last week' : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(unit === 'WPM' || unit === '%' ? 1 : 0)} ${unit} vs last week`; };

export class InsightsView {
  private host: HTMLElement;
  private ctx: InsightsCtx;
  private analysisHost = h('div');
  private analysis: AnalysisView;
  constructor(host: HTMLElement, ctx: InsightsCtx) { this.host = host; this.ctx = ctx; this.analysis = new AnalysisView(this.analysisHost); }

  leave(): void { this.analysis.dispose(); }

  async render(): Promise<void> {
    const [state, sessions] = await Promise.all([this.ctx.getState(), this.ctx.listSessions()]);
    const goal = this.ctx.getDailyGoal();
    const now = Date.now(), today = dayKey(now);
    this.analysis.dispose();
    this.host.replaceChildren();

    const hero = h('section', 'hero'); hero.append(h('h1', '', 'Insights'), h('p', 'sub', 'Your practice over time. Everything is calculated on this device.'));
    this.host.append(hero, this.analysisHost);

    /* ---- weekly summary ---- */
    const w = weeklySummary(state, today);
    const wk = h('section', 'card'); wk.append(h('h2', '', 'This week'));
    const grid = h('div', 'grid');
    const tile = (l: string, v: string, sub: string) => { const c = h('div', 'card2'); c.append(h('small', '', l), h('strong', '', v), h('em', '', sub)); grid.append(c); };
    const t: WeekStats = w.thisWeek, p: WeekStats = w.lastWeek;
    tile('Practice time', `${Math.round(t.minutes)} min`, delta(t.minutes, p.minutes, 'min'));
    tile('Exercises', String(t.sessions), delta(t.sessions, p.sessions, ''));
    tile('Active days', `${t.activeDays} of 7`, delta(t.activeDays, p.activeDays, 'days'));
    tile('Average speed', t.avgWpm === null ? '—' : `${t.avgWpm.toFixed(1)} WPM`, t.avgWpm !== null && p.avgWpm !== null ? delta(t.avgWpm, p.avgWpm, 'WPM') : 'no data last week');
    tile('Average accuracy', t.avgAcc === null ? '—' : `${(t.avgAcc * 100).toFixed(1)}%`, t.avgAcc !== null && p.avgAcc !== null ? delta(t.avgAcc * 100, p.avgAcc * 100, '%') : 'no data last week');
    tile('XP earned', String(Math.round(t.xp)), delta(t.xp, p.xp, 'XP'));
    wk.append(grid, h('p', 'sub', `Current streak: ${w.streak} day${w.streak === 1 ? '' : 's'}.`));
    this.host.append(wk);

    /* ---- time spent + calendar ---- */
    const time = h('section', 'card'); time.append(h('h2', '', 'Time spent'));
    const total = Object.values(state.days).reduce((s, d) => s + d.minutes, 0);
    time.append(h('p', 'sub', `${Math.round(total)} minutes in total across ${Object.keys(state.days).length} practice days.`), renderBars(weeklyMinutes(state, today, 8).map((x) => ({ label: x.label, value: x.minutes })), { label: 'Minutes practised per week', unit: 'min' }));
    time.append(h('h3', '', 'Practice calendar'), renderCalendar(calendarGrid(state, today, 26, goal)));
    this.host.append(time);

    /* ---- progress charts + forecast ---- */
    const prog = h('section', 'card'); prog.append(h('h2', '', 'Progress'));
    const two = h('div', 'twocol wide');
    const a = h('div'); a.append(h('h3', '', 'Rating'), renderLineChart(state.history.map((x, i) => ({ x: i + 1, y: x.rating })), { label: 'Rating over time', xLabel: 'exercises', yLabel: 'rating', empty: 'Your rating history appears after a few exercises' }));
    const daily = dailySeries(state, today, 30).filter((d) => d.wpm !== null);
    const b = h('div'); b.append(h('h3', '', 'Daily average speed'), renderLineChart(daily.map((d, i) => ({ x: i + 1, y: d.wpm! })), { label: 'Average WPM per practice day', xLabel: 'practice days', yLabel: 'WPM', empty: 'Practise on two different days to see this chart' }));
    two.append(a, b);
    prog.append(two);
    const recent = Object.values(state.days).slice(-14).reduce((s, d) => s + d.sessions, 0);
    const f = forecast(state.history, state.level < 15 ? levelFloor(state.level + 1) : null, recent / 14);
    const next = state.level < 15 ? levelName(state.level + 1) : '';
    const msg = f.status === 'ok' ? `At your recent pace (about +${f.perSession!.toFixed(1)} rating per exercise) you could reach ${next} in roughly ${f.sessions} exercises, about ${f.days} day${f.days === 1 ? '' : 's'} at your current practice rate. This is an estimate, not a promise.`
      : f.status === 'plateau' ? 'Your rating has levelled off recently. A change of routine usually helps: try accuracy drills, rhythm drills or new kinds of text, and rest well.'
      : f.status === 'reached' ? `Your recent results are already at ${next} level. Promotion needs 5 strong sessions in a row.`
      : f.status === 'top' ? 'You are at the top of the ladder.' : 'After about 8 exercises I can estimate how quickly you are improving.';
    const fc = h('div', 'forecast'); fc.append(h('h3', '', 'Improvement forecast'), h('p', f.status === 'ok' ? '' : 'sub', msg));
    prog.append(fc);
    this.host.append(prog);

    /* ---- recent runs ---- */
    const runs = h('section', 'card'); runs.append(h('h2', '', 'Recent runs'), h('p', 'sub', 'Open any run for the keyboard error map, speed and rhythm charts, finger and pair breakdowns, and a replay.'));
    if (!sessions.length) runs.append(h('p', '', 'No runs yet. Finish an exercise and it appears here.'));
    const table = h('table', 'board runs');
    for (const r of [...sessions].reverse().slice(0, 30)) {
      const tr = h('tr');
      tr.append(h('td', '', new Date(r.t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })), h('td', 'sub', r.scenario), h('td', 'val', `${Math.round(r.metrics.netWpm)} WPM`), h('td', 'val', `${(r.metrics.rawAccuracy * 100).toFixed(0)}%`));
      const td = h('td', 'val'); td.append(btn('Analyze', () => { this.analysis.render(r, this.ctx.getLayout()); this.analysisHost.scrollIntoView?.(); })); tr.append(td);
      table.append(tr);
    }
    runs.append(table);
    this.host.append(runs);
  }
}
