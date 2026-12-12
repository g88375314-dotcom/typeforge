import { sound } from '../audio/engine.ts';
import { LESSONS } from '../curriculum/lessons.ts';
import type { Exercise, PlanPrefs } from '../curriculum/planner.ts';
import { layoutById, layoutFromMap, registerLayout } from '../input/layouts.ts';
import type { TypingSession } from '../input/session.ts';
import type { LearnerModel } from '../model/learner.ts';
import { summarize } from '../ranking/engine.ts';
import type { RankEvent } from '../ranking/engine.ts';
import { buildBoards } from '../ranking/leaderboard.ts';
import type { RaceOutcome } from '../ranking/ghost.ts';
import { RankingService } from '../ranking/service.ts';
import type { RankingState } from '../ranking/state.ts';
import { IndexedDbKV, MemoryKV, type KV } from '../storage/kv.ts';
import { ProfileService, type PlacementRecord, type Profile } from '../storage/profiles.ts';
import { DEFAULT_SETTINGS, type AppSettings } from '../storage/settings.ts';
import { CourseView } from './courseView.ts';
import { h } from './dom.ts';
import { renderInsights } from './insights.ts';
import { PlacementView } from './placementView.ts';
import { ProgressView } from './progressView.ts';
import { GamesView } from './gamesView.ts';
import { InsightsView } from './insightsView.ts';
import { SettingsView } from './settingsView.ts';
import { TodayView } from './todayView.ts';
import { TypingView } from './typingView.ts';

type Tab = 'today' | 'course' | 'practice' | 'games' | 'progress' | 'insights' | 'placement' | 'settings';
/** Tabs that get a button. The placement test is reached from the Today banner, Progress and first run. */
const TABS: [Tab, string][] = [['today', 'Today'], ['course', 'Course'], ['practice', 'Practice'], ['games', 'Games'], ['progress', 'Progress'], ['insights', 'Insights'], ['settings', 'Settings']];
const ALL: Tab[] = ['today', 'course', 'practice', 'games', 'progress', 'insights', 'placement', 'settings'];
const ICON_ON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const ICON_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16 9l5 6M21 9l-5 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

export async function boot(root: HTMLElement): Promise<void> {
  let kv: KV;
  let storageNote = '';
  try { kv = await IndexedDbKV.open(); }
  catch { kv = new MemoryKV(); storageNote = 'Local storage is unavailable in this browser mode, so progress will not be saved after you close the tab.'; }
  void navigator.storage?.persist?.().catch(() => { /* best effort */ });

  // If the browser can report the user's actual keyboard layout, remember it (used for Urdu, Hindi and any other language).
  const kb = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> } }).keyboard;
  if (kb?.getLayoutMap) {
    await Promise.race([kb.getLayoutMap().then((m) => { if (m.size) registerLayout(layoutFromMap(m)); }).catch(() => { /* not available */ }), new Promise((r) => setTimeout(r, 400))]);
  }

  const svc = new ProfileService(kv);
  const ranking = new RankingService(svc);
  let settings: AppSettings = await svc.getSettings();
  let profile: Profile = await svc.init();
  let model: LearnerModel = await svc.loadModel(profile.id);
  let layoutId = (await svc.getLayoutId(profile.id)) ?? 'qwerty';
  let record: PlacementRecord | null = await svc.getPlacement(profile.id);
  let prefs: PlanPrefs = await svc.getPlanPrefs(profile.id);
  let custom = await svc.getCustomText(profile.id);
  let rankState: RankingState = await ranking.get(profile.id);
  let recent: string[] = await svc.getRecent(profile.id);

  const applyTheme = (t: AppSettings['theme']) => { if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; };
  applyTheme(settings.theme);
  sound.configure(settings.sound);
  const resolvedTheme = (): 'dark' | 'light' => settings.theme === 'auto' ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : settings.theme;

  /* ---------- toast ---------- */
  const toastEl = h('div', 'toast'); toastEl.setAttribute('role', 'status'); toastEl.setAttribute('aria-live', 'polite');
  let toastTimer = 0;
  const toast = (m: string) => { toastEl.textContent = m; toastEl.classList.add('on'); window.clearTimeout(toastTimer); toastTimer = window.setTimeout(() => toastEl.classList.remove('on'), 4500); };
  if (storageNote) toast(storageNote);

  /* ---------- ranking glue ---------- */
  const summary = () => summarize(rankState, Date.now(), prefs.dailyMinutes);
  const rankChip = h('button', 'rankchip'); rankChip.type = 'button';
  const refreshChip = () => {
    const s = summary();
    rankChip.replaceChildren(h('b', '', s.initialised ? s.levelName : 'Unranked'), h('span', '', s.initialised ? ` · ${s.rating}` : ''), h('span', 'streakpip', s.streak ? ` · ${s.streak}d` : ''));
    rankChip.setAttribute('aria-label', s.initialised ? `Rank ${s.levelName}, rating ${s.rating}, streak ${s.streak} days. Open progress.` : 'Unranked. Open progress.');
  };
  const announce = (events: RankEvent[]) => {
    const xp = events.find((e) => e.type === 'xp');
    const rest = events.filter((e) => e.type !== 'xp').slice(0, 2);
    const msg = [xp?.message, ...rest.map((e) => e.message)].filter(Boolean).join(' · ');
    if (msg) toast(msg);
  };
  async function afterSession(s: TypingSession, o: { kind: 'practice' | 'exercise' | 'race'; scenario: string; rated: boolean; race?: { won: boolean } }): Promise<void> {
    const res = await ranking.record(profile.id, {
      t: Date.now(), kind: o.kind, scenario: o.scenario, rated: o.rated, metrics: s.metrics(), keystrokes: s.keystrokes, expected: s.expected, typed: s.typed,
      blockedSynthetic: s.blockedSynthetic, dailyGoalMinutes: prefs.dailyMinutes, race: o.race,
    }, model);
    rankState = res.state; refreshChip(); announce(res.events);
  }

  /* ---------- views ---------- */
  const hosts = Object.fromEntries(ALL.map((t) => [t, h('div')])) as unknown as Record<Tab, HTMLElement>;
  let saveTimer = 0;
  const updateSettings = (s: AppSettings) => {
    settings = s; applyTheme(s.theme); sound.configure(s.sound); syncMute(); practice?.applyGuide();
    window.clearTimeout(saveTimer); saveTimer = window.setTimeout(() => { void svc.saveSettings(settings); }, 300);
  };

  const today: TodayView = new TodayView(hosts.today, {
    svc, getProfile: () => profile, getModel: () => model, getLayout: () => layoutById(layoutId),
    getPrefs: () => prefs, setPrefs: async (p) => { prefs = p; await svc.savePlanPrefs(profile.id, p); refreshChip(); },
    getCustom: () => custom, setCustom: async (t) => { custom = t; await svc.saveCustomText(profile.id, t); },
    hasPlacement: () => !!record, goPlacement: () => showTab('placement'), goCourse: () => showTab('course'), toast,
    getGuide: () => settings.guide, getSummary: summary, getRecent: () => recent,
    addRecent: (t) => { recent = [...recent, t].slice(-120); void svc.pushRecent(profile.id, t); },
    onSession: (s, ex: Exercise) => { const def = LESSONS[ex.lesson]; void afterSession(s, { kind: 'exercise', scenario: def.scenario, rated: !(def.speedLocked || def.noTimer) }); },
  });
  const course = new CourseView(hosts.course, { getModel: () => model, practise: (lesson, nodeId) => { showTab('today'); today.startFree(lesson, nodeId); } });
  const settingsView = new SettingsView(hosts.settings, { get: () => settings, update: updateSettings });
  const practice = new TypingView(hosts.practice, async (session) => {
    const keys = session.keystrokes.filter((k) => k.kind !== 'backspace').length;
    if (session.blockedSynthetic > 0) return h('p', 'note', 'This run contained automated input, so it was not counted toward your model.');
    if (keys < 10) return h('p', 'note', 'Too short to learn from, so it was not recorded.');
    model.ingestSession(session, { scenario: 'prose' });
    await svc.saveModel(profile.id, model);
    await svc.addSession({ profileId: profile.id, t: Date.now(), scenario: 'prose', expected: session.expected, typed: session.typed, metrics: session.metrics(), keystrokes: session.keystrokes });
    void svc.pushRecent(profile.id, session.expected); recent = [...recent, session.expected].slice(-120);
    await afterSession(session, { kind: 'practice', scenario: 'prose', rated: true });
    return renderInsights(model, profile.name);
  }, () => layoutById(layoutId), {
    getModel: () => model, getRecent: () => recent, getGuide: () => settings.guide, toast,
    getLibrary: () => svc.getLibrary(profile.id), saveLibrary: (d) => svc.saveLibrary(profile.id, d),
  });
  const placement = new PlacementView(hosts.placement, {
    svc, getProfile: () => profile, getModel: () => model, getLayoutId: () => layoutId,
    setLayoutId: async (id) => { layoutId = id; await svc.setLayoutId(profile.id, id); practice.reload(); },
    getRecord: () => record,
    setRecord: (r) => { record = r; void ranking.placement(profile.id, r.report.rating, Date.now()).then((res) => { rankState = res.state; refreshChip(); announce(res.events); }); },
    goPractice: () => showTab('today'),
  });
  const games = new GamesView(hosts.games, {
    getProfile: () => profile, getModel: () => model, getLayout: () => layoutById(layoutId),
    listSessions: () => svc.listSessions(profile.id, 300), getRecent: () => recent, goProgress: () => showTab('progress'),
    onResult: async (s: TypingSession, outcome: RaceOutcome) => {
      model.ingestSession(s, { scenario: 'prose' });
      await svc.saveModel(profile.id, model);
      await svc.addSession({ profileId: profile.id, t: Date.now(), scenario: 'race', expected: s.expected, typed: s.typed, metrics: s.metrics(), keystrokes: s.keystrokes });
      await afterSession(s, { kind: 'race', scenario: 'prose', rated: true, race: { won: outcome.won } });
    },
  }, {
    getBest: () => ({ falling: rankState.games.falling, survival: rankState.games.survival }),
    onGame: async (r) => {
      const res = await ranking.game(profile.id, { t: Date.now(), kind: r.mode, score: r.score, seconds: r.seconds, wordsCleared: r.wordsCleared, dailyGoalMinutes: prefs.dailyMinutes });
      rankState = res.state; refreshChip(); announce(res.events);
    },
  });
  const insights = new InsightsView(hosts.insights, {
    getProfile: () => profile, getState: () => ranking.get(profile.id), getDailyGoal: () => prefs.dailyMinutes,
    listSessions: () => svc.listSessions(profile.id, 200), getLayout: () => layoutById(layoutId),
  });
  const progress = new ProgressView(hosts.progress, {
    getProfile: () => profile, getModel: () => model, getState: () => ranking.get(profile.id), getDailyGoal: () => prefs.dailyMinutes, theme: resolvedTheme,
    boards: async () => buildBoards(await svc.listRankings(), profile.id, Date.now()),
    latestSession: async () => (await svc.listSessions(profile.id, 1))[0] ?? null,
    goRace: () => showTab('games'), goPlacement: () => showTab('placement'), toast,
  });
  placement.show();

  /* ---------- top bar ---------- */
  const bar = h('header', 'appbar');
  const inner = h('div', 'appbar-in');
  const brand = h('a', 'brand'); brand.href = '#'; brand.addEventListener('click', (e) => { e.preventDefault(); showTab('today'); });
  const logo = document.createElement('img'); logo.src = './logo.svg'; logo.alt = ''; logo.width = 30; logo.height = 30;
  brand.append(logo, h('span', '', 'TypeForge'));
  const tabsEl = h('nav', 'tabs'); tabsEl.setAttribute('aria-label', 'Sections');
  const tabBtns = {} as Record<Tab, HTMLButtonElement>;
  for (const [id, label] of TABS) { const b = h('button', 'tab', label); b.type = 'button'; b.addEventListener('click', () => showTab(id)); tabBtns[id] = b; tabsEl.append(b); }

  const tools = h('div', 'appbar-tools');
  rankChip.addEventListener('click', () => showTab('progress'));
  refreshChip();
  const mute = h('button', 'iconbtn'); mute.type = 'button';
  const syncMute = () => { mute.innerHTML = settings.sound.muted || settings.sound.profile === 'off' ? ICON_OFF : ICON_ON; mute.setAttribute('aria-label', settings.sound.muted ? 'Unmute typing sounds' : 'Mute typing sounds'); mute.setAttribute('aria-pressed', String(settings.sound.muted)); };
  mute.addEventListener('click', () => { updateSettings({ ...settings, sound: { ...settings.sound, muted: !settings.sound.muted } }); if (tabsActive === 'settings') settingsView.render(); toast(settings.sound.muted ? 'Typing sounds muted.' : 'Typing sounds on.'); });
  syncMute();

  const profBtn = h('button', 'profbtn'); profBtn.type = 'button'; profBtn.setAttribute('aria-haspopup', 'menu'); profBtn.setAttribute('aria-expanded', 'false');
  const menu = h('div', 'menu'); menu.hidden = true; menu.setAttribute('role', 'menu');
  const file = h('input'); file.type = 'file'; file.accept = 'application/json,.json'; file.hidden = true;

  const closeMenu = () => { menu.hidden = true; profBtn.setAttribute('aria-expanded', 'false'); };
  const run = (fn: () => void | Promise<void>) => () => { closeMenu(); void Promise.resolve(fn()).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Something went wrong.')); };
  const item = (label: string, fn: () => void | Promise<void>, danger = false) => { const b = h('button', danger ? 'menu-item danger' : 'menu-item', label); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.addEventListener('click', run(fn)); return b; };

  async function loadProfileState(): Promise<void> {
    ranking.invalidate();
    model = await svc.loadModel(profile.id);
    layoutId = (await svc.getLayoutId(profile.id)) ?? 'qwerty';
    record = await svc.getPlacement(profile.id);
    prefs = await svc.getPlanPrefs(profile.id);
    custom = await svc.getCustomText(profile.id);
    rankState = await ranking.get(profile.id);
    recent = await svc.getRecent(profile.id);
    refreshChip(); practice.reload(); placement.show(); today.reset(); course.render();
  }
  async function switchTo(id: string): Promise<void> {
    const list = await svc.listProfiles();
    profile = list.find((p) => p.id === id) ?? profile;
    await svc.setActive(profile.id);
    await loadProfileState();
    await renderMenu();
    showTab(!record && model.sessions === 0 ? 'placement' : 'today');
    toast(`Switched to “${profile.name}”.`);
  }
  async function renderMenu(): Promise<void> {
    const list = await svc.listProfiles();
    profBtn.replaceChildren(h('span', 'avatar', profile.name.slice(0, 1).toUpperCase()), h('span', 'pname', profile.name), h('span', 'pcaret', '▾'));
    menu.replaceChildren(h('div', 'menu-title', 'Profiles'));
    for (const p of list) {
      const b = h('button', 'menu-item', p.name); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(p.id === profile.id));
      if (p.id === profile.id) b.classList.add('on');
      b.addEventListener('click', run(() => switchTo(p.id)));
      menu.append(b);
    }
    menu.append(
      h('div', 'menu-sep'),
      item('New profile…', async () => { const name = prompt('Name for the new profile?'); if (!name) return; const p = await svc.createProfile(name); await switchTo(p.id); }),
      item('Delete this profile…', async () => {
        if (!confirm(`Delete profile “${profile.name}” and all of its history? This cannot be undone.`)) return;
        await svc.deleteProfile(profile.id); await switchTo((await svc.init()).id);
      }, true),
      h('div', 'menu-sep'),
      item('Export a backup', async () => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(await svc.exportAll())], { type: 'application/json' }));
        a.download = `typeforge-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(a.href);
        toast('Backup downloaded.');
      }),
      item('Import a backup…', () => file.click()),
      item('Delete everything…', async () => {
        if (!confirm('Delete ALL profiles, models and history stored by TypeForge on this device? This cannot be undone.')) return;
        await svc.deleteEverything();
        settings = DEFAULT_SETTINGS; applyTheme(settings.theme); sound.configure(settings.sound); syncMute();
        profile = await svc.init(); await loadProfileState(); await renderMenu(); showTab('placement');
        toast('Everything deleted. A fresh profile was created.');
      }, true),
    );
  }
  profBtn.addEventListener('click', (e) => { e.stopPropagation(); const open = menu.hidden; menu.hidden = !open; profBtn.setAttribute('aria-expanded', String(open)); });
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target as Node)) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { closeMenu(); profBtn.focus(); } });
  file.addEventListener('change', () => {
    const f = file.files?.[0];
    if (!f) return;
    void f.text().then(async (txt) => { const n = await svc.importAll(JSON.parse(txt)); await renderMenu(); toast(`Imported ${n} profile${n === 1 ? '' : 's'} (added alongside yours).`); })
      .catch((e: unknown) => toast(`Import failed: ${e instanceof Error ? e.message : 'invalid file'}`)).finally(() => { file.value = ''; });
  });

  const profWrap = h('div', 'profwrap'); profWrap.append(profBtn, menu);
  tools.append(rankChip, mute, profWrap, file);
  inner.append(brand, tabsEl, tools);
  bar.append(inner);

  /* ---------- tabs ---------- */
  let tabsActive: Tab = 'today';
  function showTab(t: Tab): void {
    if (tabsActive === 'today' && t !== 'today') today.leave();
    if (tabsActive === 'games' && t !== 'games') games.leave();
    if (tabsActive === 'insights' && t !== 'insights') insights.leave();
    tabsActive = t;
    for (const id of ALL) { hosts[id].hidden = id !== t; tabBtns[id]?.setAttribute('aria-current', id === t ? 'page' : 'false'); tabBtns[id]?.classList.toggle('on', id === t); }
    if (t === 'today') today.enter();
    else if (t === 'course') course.render();
    else if (t === 'settings') settingsView.render();
    else if (t === 'practice') practice.focus();
    else if (t === 'progress') void progress.render();
    else if (t === 'games') games.show();
    else if (t === 'insights') void insights.render();
    window.scrollTo({ top: 0 });
  }

  const main = h('main', 'page');
  for (const id of ALL) main.append(hosts[id]);
  root.append(bar, main, toastEl);
  await renderMenu();
  showTab(!record && model.sessions === 0 ? 'placement' : 'today');
}
