import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeEl, installFakeDom, typeInto } from './helpers/fakeDom.ts';
installFakeDom();

const { TodayView } = await import('../src/ui/todayView.ts');
const { CourseView } = await import('../src/ui/courseView.ts');
const { SettingsView } = await import('../src/ui/settingsView.ts');
const { PlacementView } = await import('../src/ui/placementView.ts');
const { TypingView } = await import('../src/ui/typingView.ts');
const { renderInsights } = await import('../src/ui/insights.ts');
const { boot } = await import('../src/ui/app.ts');
const { ProfileService } = await import('../src/storage/profiles.ts');
const { MemoryKV } = await import('../src/storage/kv.ts');
const { LearnerModel } = await import('../src/model/learner.ts');
const { PlacementEngine } = await import('../src/placement/engine.ts');
const { QWERTY } = await import('../src/input/layouts.ts');
const { DEFAULT_SETTINGS } = await import('../src/storage/settings.ts');
const { DEFAULT_PREFS } = await import('../src/curriculum/planner.ts');
const { ProgressView } = await import('../src/ui/progressView.ts');
const { RaceView } = await import('../src/ui/raceView.ts');
const { newRankingState } = await import('../src/ranking/state.ts');
const { recordSession, summarize } = await import('../src/ranking/engine.ts');
const { buildBoards } = await import('../src/ranking/leaderboard.ts');
const { GamesView } = await import('../src/ui/gamesView.ts');
const { InsightsView } = await import('../src/ui/insightsView.ts');
const { mulberry32, typeText, CORPUS } = await import('./helpers/sim.ts');

const el = () => new FakeEl('div');
const textOf = (e: FakeEl) => e.textContent;
/** The text a typing surface is currently asking for. */
const target = (host: FakeEl) => host.querySelectorAll('.ch').map((c) => c.textContent).join('');

let sessionsSeen = 0;
const recentList: string[] = [];
async function todayCtx(model = new LearnerModel(0)) {
  const svc = new ProfileService(new MemoryKV());
  const profile = await svc.init();
  let prefs = { ...DEFAULT_PREFS, focus: [] as string[] };
  const toasts: string[] = [];
  return {
    model, svc, profile, toasts, wentTo: [] as string[],
    ctx: {
      svc, getProfile: () => profile, getModel: () => model, getLayout: () => QWERTY,
      getPrefs: () => prefs, setPrefs: async (p: typeof prefs) => { prefs = p; },
      getCustom: () => '', setCustom: async () => {},
      hasPlacement: () => false, goPlacement: () => {}, goCourse: () => {}, toast: (m: string) => { toasts.push(m); },
      getGuide: () => ({ keyboard: true, hands: true }), getSummary: () => summarize(newRankingState(), Date.now(), 15), getRecent: () => recentList,
      addRecent: (t: string) => { recentList.push(t); }, onSession: () => { sessionsSeen++; },
    },
  };
}

test('Today screen: hero, explained plan, plan settings and the lesson library', async () => {
  const { ctx } = await todayCtx();
  const host = el();
  const today = new TodayView(host as never, ctx as never);
  today.show();
  const t = textOf(host);
  for (const s of ['Today, Me', "Today's plan", 'Start session', 'Your plan settings', 'Lesson library', 'Take the test', 'Daily time', 'Focus areas']) assert.ok(t.includes(s), `missing "${s}"`);
  assert.ok(host.querySelectorAll('.plan-item').length >= 3);
  assert.ok(host.querySelectorAll('.lesson-card').length >= 12);
  assert.ok(host.querySelectorAll('.chipbtn').length === 8);
});

test('a full session runs through the real typing surface and learns from it', async () => {
  const { ctx, model } = await todayCtx();
  const host = el();
  const today = new TodayView(host as never, ctx as never);
  today.show();
  host.byText('Start session', 'button')!.click();
  assert.ok(host.querySelector('.stage') && textOf(host).includes('Skip this exercise'));
  assert.ok(textOf(host).includes('Warm-up'));
  const text = target(host);
  assert.ok(text.length > 20);
  typeInto(host, text);
  const res = host.querySelector('.resultcard')!;
  assert.ok(!res.classList.contains('hidden'), 'result card should show after finishing');
  assert.match(textOf(res), /\d+ WPM/);
  assert.match(textOf(res), /% accurate/);
  assert.equal(model.sessions, 1);
  today.reset();                                      // clears the live-coaching timer
});

test('free practice of a chosen lesson works and is labelled', async () => {
  const { ctx, model } = await todayCtx();
  const host = el();
  const today = new TodayView(host as never, ctx as never);
  today.startFree('numbers');
  assert.ok(textOf(host).includes('Free practice') && host.querySelector('.extitle')!.textContent.includes('Numbers'));
  typeInto(host, target(host));
  assert.equal(model.sessions, 1);
  today.reset();
});

test('stop-on-error lessons hold the cursor on a wrong key until the right one is pressed', async () => {
  const { ctx, model } = await todayCtx();
  const host = el();
  const today = new TodayView(host as never, ctx as never);
  today.startFree('accuracy');
  const text = target(host);
  const wrong = text[3] === 'z' ? 'x' : 'z';
  typeInto(host, text.slice(0, 3), { start: 5000 });
  typeInto(host, wrong, { start: 6000 });             // wrong key: the cursor must NOT advance
  assert.equal(model.sessions, 0);
  assert.equal(host.querySelectorAll('.ch').filter((c) => c.classList.contains('ok')).length, 3);
  typeInto(host, text.slice(3), { start: 7000 });     // now the right keys: the exercise completes
  assert.equal(model.sessions, 1);
  assert.ok(model.errors >= 1, 'the wrong key still counts as an error for learning');
  today.reset();
});

test('Course map: statuses, "why this next?", node detail and practise', async () => {
  const model = new LearnerModel(0);
  const picked: string[] = [];
  const host = el();
  const view = new CourseView(host as never, { getModel: () => model, practise: (_l, id) => { picked.push(id); } });
  view.render();
  const t = textOf(host);
  for (const s of ['Your course', 'Why this next?', 'Home row: index fingers', 'Recommended next', 'Coming later', 'Practise this now', 'Foundation', 'Advanced']) assert.ok(t.includes(s), `missing "${s}"`);
  assert.ok(host.querySelectorAll('.node').length >= 25);
  host.byText('Practise this now', 'button')!.click();
  assert.deepEqual(picked, ['hr-index']);
  host.querySelectorAll('.node').find((n) => n.textContent.includes('Whole alphabet') || n.textContent.includes('The whole alphabet'))!.click();
  assert.ok(textOf(host.querySelector('.node-detail')!).includes('The whole alphabet'));
  assert.ok(textOf(host.querySelector('.node-detail')!).includes('Practise anyway'));
  host.byText('Practise anyway', 'button')!.click();
  assert.equal(picked[1], 'alphabet');
});

test('Settings: sound profiles, theme, volume and toggles all update the latest settings', () => {
  let s = structuredClone(DEFAULT_SETTINGS);
  const updates: typeof s[] = [];
  const host = el();
  const view = new SettingsView(host as never, { get: () => s, update: (n) => { s = n; updates.push(n); } });
  view.render();
  const t = textOf(host);
  for (const x of ['Appearance', 'Typing sound', 'Thock', 'Mechanical', 'Typewriter', 'Soft', 'Play a test sound', 'Volume']) assert.ok(t.includes(x), `missing "${x}"`);
  host.querySelectorAll('.sound-card').find((c) => c.textContent.includes('Mechanical'))!.click();
  assert.equal(s.sound.profile, 'mechanical');
  host.byText('Dark', 'button')!.click();
  assert.equal(s.theme, 'dark');
  assert.equal(s.sound.profile, 'mechanical', 'a theme change must not undo the sound choice');
  const slider = host.querySelectorAll('input').find((i) => i.type === 'range')!;
  slider.value = '25'; slider.dispatch('change');
  assert.equal(s.sound.volume, 0.25);
  const boxes = host.querySelectorAll('input').filter((i) => i.type === 'checkbox');
  boxes[1]!.checked = true; boxes[1]!.dispatch('change');
  assert.equal(s.sound.errorCue, true);
  assert.equal(s.sound.volume, 0.25, 'toggles keep earlier changes');
  assert.ok(updates.length >= 4);
});

function sampleReport() {
  const rng = mulberry32(21);
  const model = new LearnerModel(0);
  const e = new PlacementEngine(model, { rng, now: () => 5e6 });
  while (!e.done) e.submit(typeText(e.current()!.text, { baseMs: 190, jitter: 0.25, fingerMult: { L5: 1.9 }, fingerErr: { L5: 0.08 }, baseErr: 0.02 }, rng));
  return { report: e.report(), model };
}

test('Placement: report screen shows the heat map, fingers, weak spots and plan; retake returns to the intro', async () => {
  const { report, model } = sampleReport();
  const svc = new ProfileService(new MemoryKV());
  const profile = await svc.init();
  const host = el();
  let layout = 'qwerty';
  const view = new PlacementView(host as never, {
    svc, getProfile: () => profile, getModel: () => model, getLayoutId: () => layout, setLayoutId: async (id) => { layout = id; },
    getRecord: () => ({ t: 1, report }), setRecord: () => {}, goPractice: () => {},
  });
  view.show();
  const t = textOf(host);
  for (const x of ['Your placement report', 'Keyboard heat map', 'Fingers', 'Weakest spots', 'Your course plan (preview)', 'Starting rating', 'Left pinky']) assert.ok(t.includes(x), `missing "${x}"`);
  assert.equal(host.querySelectorAll('rect').length, QWERTY.keys.length);
  host.byText('Retake the test', 'button')!.click();
  assert.ok(textOf(host).includes('Start the test') && textOf(host).includes('Your keyboard'));
});

test('Placement: the test itself starts, accepts a typed line and reports the result', async () => {
  const model = new LearnerModel(0);
  const svc = new ProfileService(new MemoryKV());
  const profile = await svc.init();
  const host = el();
  const view = new PlacementView(host as never, {
    svc, getProfile: () => profile, getModel: () => model, getLayoutId: () => 'qwerty', setLayoutId: async () => {},
    getRecord: () => null, setRecord: () => {}, goPractice: () => {},
  });
  view.show();
  assert.ok(textOf(host).includes('Placement test'));
  host.byText('Start the test', 'button')!.click();
  assert.match(textOf(host), /Stage 1 of \d+/);
  typeInto(host, target(host));
  assert.match(textOf(host), /Last line: \d+ WPM/);
  assert.equal(model.sessions, 1);
  view.showIntro();                                   // clears the pending timer
});

test('Practice view: a typed text produces the result screen and calls the learning hook', async () => {
  let learned = 0;
  const host = el();
  new TypingView(host as never, async () => { learned++; return null; }, () => QWERTY);
  typeInto(host, target(host));
  assert.ok(textOf(host).includes('Session result') && textOf(host).includes('Error types'));
  assert.equal(learned, 1);
});

test('Insights panel summarises a trained model', () => {
  const rng = mulberry32(3);
  const m = new LearnerModel(0);
  for (let i = 0; i < 8; i++) m.ingestSession(typeText(CORPUS[i % 6]!, { baseMs: 190, jitter: 0.2, fingerMult: { L5: 1.8 }, baseErr: 0.03 }, rng), { now: i });
  const box = renderInsights(m, 'Me') as unknown as FakeEl;
  assert.ok(textOf(box).includes('What TypeForge learned') && textOf(box).includes('Costliest weak spots'));
});

test('the whole app boots: tabs, first-run placement, navigation between every screen', async () => {
  const root = el();
  await boot(root as never);
  const t = textOf(root);
  for (const x of ['TypeForge', 'Today', 'Course', 'Practice', 'Games', 'Progress', 'Insights', 'Settings', 'Unranked']) assert.ok(t.includes(x), `missing "${x}"`);
  const tabs = root.querySelectorAll('.tab');
  assert.equal(tabs.length, 7);
  const hostsHidden = () => root.querySelector('.page')!.children.map((c) => (c as FakeEl).hidden);
  assert.deepEqual(hostsHidden(), [true, true, true, true, true, true, false, true], 'a brand-new user lands on the placement test');
  const go = (label: string) => { tabs.find((x) => x.textContent === label)!.click(); };
  go('Today');
  assert.ok(textOf(root).includes('Today, Me'));
  go('Course'); assert.ok(textOf(root).includes('Your course'));
  go('Settings'); assert.ok(textOf(root).includes('Typing sound'));
  go('Practice'); assert.ok(root.querySelector('.stage'));
  go('Games'); assert.ok(textOf(root).includes('Falling Words') && textOf(root).includes('Bot pack'));
  go('Insights'); await new Promise((r) => setTimeout(r, 30)); assert.ok(textOf(root).includes('This week') && textOf(root).includes('Practice calendar'));
  go('Progress'); await new Promise((r) => setTimeout(r, 20)); assert.ok(textOf(root).includes('Achievements') && textOf(root).includes('Leaderboards'));
  assert.ok(root.querySelector('.profbtn')!.textContent.includes('Me'));
  assert.ok(root.querySelectorAll('.menu-item').length >= 6);
  go('Today');
});

/* ------------------------------ Stage 5 screens ------------------------------ */
function seededState(sessions = 6) {
  let s = newRankingState();
  const rng = mulberry32(8);
  for (let i = 0; i < sessions; i++) {
    const sess = typeText(`${CORPUS[i % 6]} ${CORPUS[(i + 1) % 6]}`, { baseMs: 180, jitter: 0.3, baseErr: 0.03 }, rng);
    s = recordSession(s, { t: Date.now() - (sessions - i) * 60_000, kind: 'exercise', scenario: 'prose', rated: true, metrics: sess.metrics(), keystrokes: sess.keystrokes, expected: sess.expected, typed: sess.typed, blockedSynthetic: 0, dailyGoalMinutes: 1 }).state;
  }
  return s;
}

test('Today session reports each finished exercise to ranking and remembers the text', async () => {
  const before = sessionsSeen, recentBefore = recentList.length;
  const { ctx } = await todayCtx();
  const host = el();
  const today = new TodayView(host as never, ctx as never);
  today.startFree('wordlist');
  typeInto(host, target(host));
  assert.equal(sessionsSeen, before + 1);
  assert.equal(recentList.length, recentBefore + 1);
  today.reset();
});

test('Progress screen: rank, goals, radar, bests, achievements, leaderboards and share cards', async () => {
  const state = seededState();
  const model = new LearnerModel(0);
  const rows = buildBoards([{ id: 'p1', name: 'Me', state }, { id: 'p2', name: 'Sara', state: newRankingState() }], 'p1', Date.now());
  const toasts: string[] = [];
  const host = el();
  const view = new ProgressView(host as never, {
    getProfile: () => ({ id: 'p1', name: 'Me', createdAt: 0 }), getModel: () => model, getState: async () => state, getDailyGoal: () => 1, theme: () => 'dark',
    boards: async () => rows, latestSession: async () => null, goRace: () => {}, goPlacement: () => {}, toast: (m: string) => { toasts.push(m); },
  });
  await view.render();
  const t = textOf(host);
  for (const x of ['Your rank', 'Rating', 'Goals', 'Skills', 'Rating history', 'Personal bests', 'Achievements', 'Leaderboards', 'Share a result card', 'First steps', 'Sara']) assert.ok(t.includes(x), `missing "${x}"`);
  assert.equal(host.querySelectorAll('.ach').length >= 28, true);
  assert.ok(host.querySelectorAll('.ach').filter((a) => a.classList.contains('on')).length >= 1);
  assert.ok(host.querySelectorAll('circle').length >= 7, 'radar dots');
  assert.equal(host.querySelectorAll('.board tr').length >= 0, true);
  host.byText('Rank card', 'button')!.click();
  await new Promise((r) => setTimeout(r, 10));
  const canvas = host.querySelector('canvas');
  assert.ok(canvas, 'a canvas should be created');
  const drawn = ((globalThis as Record<string, unknown>).__canvasTexts as string[]);
  assert.ok(drawn.includes('TypeForge') && drawn.includes('RANK CARD'));
  assert.ok(host.byText('Download PNG', 'button'));
  host.byText('Download PNG', 'button')!.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(toasts.includes('Card saved.'));
  host.byText('Leaderboards')!;
  host.querySelectorAll('.segbtn').find((b) => b.textContent === 'XP')!.click();
});

test('Progress screen for a brand-new profile invites the placement test', async () => {
  const host = el();
  let went = '';
  const view = new ProgressView(host as never, {
    getProfile: () => ({ id: 'p1', name: 'Me', createdAt: 0 }), getModel: () => new LearnerModel(0), getState: async () => newRankingState(), getDailyGoal: () => 15, theme: () => 'light',
    boards: async () => buildBoards([], 'p1', Date.now()), latestSession: async () => null, goRace: () => {}, goPlacement: () => { went = 'placement'; }, toast: () => {},
  });
  await view.render();
  assert.ok(textOf(host).includes('Not rated yet') && textOf(host).includes('not rated'));
  host.byText('Take the placement test', 'button')!.click();
  assert.equal(went, 'placement');
});

test('Race screen: pick a bot, race it with the real typing surface, win, and report the result', async () => {
  const results: { won: boolean; label: string }[] = [];
  const host = el();
  const view = new RaceView(host as never, {
    getProfile: () => ({ id: 'p1', name: 'Me', createdAt: 0 }), getModel: () => new LearnerModel(0), getLayout: () => QWERTY,
    listSessions: async () => [], getRecent: () => [], goProgress: () => {},
    onResult: async (_s, outcome, ghost) => { results.push({ won: outcome.won, label: ghost.label }); },
  });
  await view.show();
  const t0 = textOf(host);
  for (const x of ['Races', 'Your best run', 'Your last run', 'A bot', 'Bot pack', 'Start the race']) assert.ok(t0.includes(x), `missing "${x}"`);
  assert.ok(host.querySelectorAll('.sound-card').filter((c) => c.disabled).length === 2, 'own-run ghosts are disabled until runs exist');
  const slider = host.querySelectorAll('input').find((i) => i.type === 'range')!;
  slider.value = '20'; slider.dispatch('input');
  host.byText('Start the race', 'button')!.click();
  assert.ok(textOf(host).includes('You vs Bot at 20 WPM'));
  typeInto(host, target(host), { gapMs: 110 });          // about 110 WPM against a 20 WPM bot
  assert.deepEqual(results.map((r) => r.won), [true]);
  assert.ok(textOf(host).includes('You win!'));
  view.leave();
});

test('Race screen: a ghost of your own best run is offered once stored runs exist', async () => {
  const rng = mulberry32(5);
  const text = `${CORPUS[1]} ${CORPUS[2]}`;
  const s = typeText(text, { baseMs: 170, jitter: 0.3, baseErr: 0.02 }, rng);
  const rec = { t: 1, scenario: 'prose', expected: s.expected, typed: s.typed, metrics: s.metrics(), keystrokes: s.keystrokes };
  const host = el();
  const view = new RaceView(host as never, {
    getProfile: () => ({ id: 'p1', name: 'Me', createdAt: 0 }), getModel: () => new LearnerModel(0), getLayout: () => QWERTY,
    listSessions: async () => [rec], getRecent: () => [], goProgress: () => {}, onResult: async () => {},
  });
  await view.show();
  assert.equal(host.querySelectorAll('.sound-card').filter((c) => c.disabled).length, 0);
  host.byText('Start the race', 'button')!.click();
  assert.ok(textOf(host).includes('Your best run'));
  assert.equal(target(host), text, 'the race is run on the same text as the stored run');
  view.leave();
});

/* ------------------------------ Stage 6 screens ------------------------------ */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const chip = (host: FakeEl, label: string) => host.querySelectorAll('.chipbtn').find((b) => b.textContent === label)!;
function practice(docs: { id: string; title: string; text: string; pos: number; addedAt: number }[] = []) {
  let store = docs;
  const saved: (typeof docs)[] = [], toasts: string[] = [];
  const extra = { getModel: () => new LearnerModel(0), getRecent: () => [] as string[], getGuide: () => ({ keyboard: true, hands: true }), getLibrary: async () => store, saveLibrary: async (d: typeof docs) => { store = d; saved.push(d); }, toast: (m: string) => { toasts.push(m); } };
  const host = el();
  const view = new TypingView(host as never, async () => null, () => QWERTY, extra);
  return { host, view, saved, toasts };
}

test('Practice modes: the mode bar, word-count and custom text', async () => {
  const { host } = practice();
  await sleep(5);
  for (const x of ['Free', 'Timed', 'Word count', 'Quote', 'Zen', 'Custom', 'Code', 'Numbers', 'Library', 'Language']) assert.ok(textOf(host).includes(x), `missing "${x}"`);
  chip(host, 'Word count').click();
  chip(host, '10').click();
  assert.equal(target(host).split(' ').length, 10);
  chip(host, 'Custom').click();
  assert.ok(textOf(host).includes('Paste or import some text first.'));
  const ta = host.querySelector('.custom')!;
  ta.value = 'He said \u201Chi\u201D \u2014 and left\u2026 for good.';
  host.byText('Type this text', 'button')!.click();
  assert.equal(target(host), 'He said "hi" - and left... for good.');
});

test('Practice modes: a timed test ends when the clock runs out and scores what you typed', async () => {
  const { host } = practice();
  await sleep(5);
  chip(host, 'Timed').click();
  chip(host, '15 s').click();
  assert.ok(host.querySelector('.stage')!.classList.contains('scroll'));
  assert.equal(host.querySelectorAll('.hudcell').find((c) => c.textContent.includes('seconds left'))!.hidden, false);
  assert.ok(target(host).length >= 150);
  typeInto(host, target(host).slice(0, 25), { start: -100000 });   // timestamps far in the past: the 15 s deadline has long gone
  await sleep(300);                                    // ...and is noticed on the next clock tick
  assert.ok(textOf(host).includes('15 second test: result'), 'the run should have ended by itself');
});

test('Practice modes: import a file, then type a book with your place saved', async () => {
  const { host, view, saved, toasts } = practice();
  await sleep(5);
  const buf = (t: string) => new TextEncoder().encode(t).buffer as ArrayBuffer;
  await view.importFile({ name: 'notes.txt', arrayBuffer: async () => buf('Plain words for practice. '.repeat(10)) });
  assert.ok(target(host).startsWith('Plain words for practice.'));
  chip(host, 'Library').click();
  await view.importFile({ name: 'book.txt', arrayBuffer: async () => buf('The cat sat on the warm mat. A dog barked at the quiet moon. '.repeat(30)) });
  assert.equal(saved.length, 1);
  assert.ok(toasts.some((t) => t.includes('Added')));
  const first = target(host);
  assert.ok(first.length > 100 && first.length < 450 && /[.]$/.test(first), `passage: ${first}`);
  typeInto(host, first);
  assert.equal(saved.length, 2, 'finishing a passage saves the reading position');
  assert.ok(saved[1]![0]!.pos >= first.length);
  await view.importFile({ name: 'x.png', arrayBuffer: async () => new ArrayBuffer(8) });
  assert.ok(toasts.some((t) => t.includes('Unsupported')));
});

test('Practice modes: Arabic is right-to-left on the Arabic layout; the keyboard guide follows', async () => {
  const { host } = practice();
  await sleep(5);
  const sel = host.querySelectorAll('select').find((x) => x.getAttribute('aria-label') === 'Language')!;
  sel.value = 'ar'; sel.dispatch('change');
  assert.ok(host.querySelector('.stage')!.classList.contains('rtl'));
  assert.ok(/[\u0600-\u06FF]/.test(target(host)));
  assert.ok(host.querySelectorAll('.kkey').some((k) => k.textContent.includes('ش')), 'the on-screen keyboard shows Arabic letters');
});

test('On-screen keyboard: finger colours, the next key lit, Shift for capitals, and cleared at the end', async () => {
  const { host } = practice();
  await sleep(5);
  const keys = host.querySelectorAll('.kkey');
  assert.equal(keys.length, QWERTY.keys.length + 2);
  assert.ok(keys.some((k) => k.classList.contains('f-pinky')) && keys.some((k) => k.classList.contains('f-index')));
  assert.equal(host.querySelectorAll('.fing').length, 10);
  const lit = () => host.querySelectorAll('.kkey').filter((k) => k.classList.contains('next'));
  assert.equal(lit().length, 1, 'exactly one key is the next key');
  typeInto(host, target(host));
  assert.equal(lit().length, 0, 'nothing is highlighted when the text is finished');
  assert.ok(host.querySelector('.tip')!.textContent.startsWith('Tip:'));
});

test('Run analysis: error map, charts, fingers, pairs and a working replay', async () => {
  const { host } = practice();
  await sleep(5);
  typeInto(host, target(host), { wrongAt: [4, 9, 15] });
  host.byText('Analyze this run', 'button')!.click();
  const t = textOf(host);
  for (const x of ['Run analysis', 'Where the mistakes were', 'Speed over time', 'Rhythm', 'Fingers', 'Slowest letter pairs', 'Most error-prone pairs', 'Replay']) assert.ok(t.includes(x), `missing "${x}"`);
  assert.ok(host.querySelectorAll('rect').filter((r) => r.classList.contains('gb')).length > 20);
  const slider = host.querySelectorAll('input').find((i) => i.getAttribute('aria-label') === 'Replay position')!;
  assert.equal(slider.value, '0');
  host.byText('Play', 'button')!.click();
  await sleep(250);
  assert.ok(Number(slider.value) > 0, 'the replay advances');
  host.byText('Pause', 'button')!.click();
  const replayText = host.querySelector('.replaytext')!;
  slider.value = slider.max; slider.dispatch('input');
  const chars = replayText.querySelectorAll('.ch');
  assert.ok(chars.filter((c) => c.classList.contains('ok')).length > 20, 'at the end of the replay the typed text is shown');
  assert.ok(chars.filter((c) => c.classList.contains('bad')).length >= 1, 'the three deliberate mistakes are highlighted');
});

test('Games hub: Falling Words is playable and reports its result', async () => {
  const results: { mode: string; score: number }[] = [];
  const host = el();
  const games = new GamesView(host as never, {
    getProfile: () => ({ id: 'p', name: 'Me', createdAt: 0 }), getModel: () => new LearnerModel(0), getLayout: () => QWERTY, listSessions: async () => [], getRecent: () => [], goProgress: () => {}, onResult: async () => {},
  }, { getBest: () => ({ falling: 120, survival: 40 }), onGame: async (r) => { results.push(r); } });
  games.show();
  for (const x of ['Games', 'Ghost race', 'Bot pack', 'Falling Words', 'Survival']) assert.ok(textOf(host).includes(x), `missing "${x}"`);
  host.byText('Falling Words', 'button')!.click();
  assert.ok(textOf(host).includes('Your best score: 120'));
  host.byText('Start', 'button')!.click();
  assert.ok(host.querySelector('.gamefield'));
  const word = host.querySelector('.gword')!.textContent;
  const sink = host.querySelector('.sink')!;
  for (const ch of word) sink.dispatch('keydown', { key: ch, ctrlKey: false, metaKey: false, altKey: false });
  assert.ok(Number(host.querySelectorAll('.hudcell')[0]!.children[0]!.textContent) >= word.length * 10, 'clearing a word scores');
  for (let i = 0; i < 600 && !textOf(host).includes('Game over'); i++) games.falling.tick(400);
  assert.ok(textOf(host).includes('Game over'));
  assert.equal(results.length, 1); assert.equal(results[0]!.mode, 'falling'); assert.ok(results[0]!.score >= 30);
  host.byText('Back to games', 'button')!.click();
  assert.ok(textOf(host).includes('Survival'));
});

test('Games hub: the bot pack race has three bots and a winner', async () => {
  const outcomes: boolean[] = [];
  const host = el();
  const games = new GamesView(host as never, {
    getProfile: () => ({ id: 'p', name: 'Me', createdAt: 0 }), getModel: () => new LearnerModel(0), getLayout: () => QWERTY, listSessions: async () => [], getRecent: () => [], goProgress: () => {},
    onResult: async (_s, o) => { outcomes.push(o.won); },
  }, { getBest: () => ({ falling: 0, survival: 0 }), onGame: async () => {} });
  games.show();
  host.byText('Bot pack', 'button')!.click();
  await sleep(10);
  const slider = host.querySelectorAll('input').find((i) => i.type === 'range')!;
  slider.value = '20'; slider.dispatch('input');
  host.byText('Start the race', 'button')!.click();
  assert.ok(textOf(host).includes('Pack race') && textOf(host).includes('You vs 3 bots'));
  assert.equal(host.querySelectorAll('.lane').length, 4);
  typeInto(host, target(host), { gapMs: 110 });
  assert.deepEqual(outcomes, [true]);
  assert.ok(textOf(host).includes('You win!'));
  games.leave();
});

test('Insights: weekly summary, time spent, calendar, progress, forecast and run analysis', async () => {
  const state = seededState(10);
  const rng = mulberry32(2);
  const sessions = Array.from({ length: 3 }, (_, i) => { const s = typeText(CORPUS[i]!, { baseMs: 180, jitter: 0.3, baseErr: 0.03 }, rng); return { t: Date.now() - i * 60_000, scenario: 'prose', expected: s.expected, typed: s.typed, metrics: s.metrics(), keystrokes: s.keystrokes }; });
  const host = el();
  const view = new InsightsView(host as never, { getProfile: () => ({ id: 'p', name: 'Me', createdAt: 0 }), getState: async () => state, getDailyGoal: () => 1, listSessions: async () => sessions, getLayout: () => QWERTY });
  await view.render();
  for (const x of ['Insights', 'This week', 'Practice time', 'Time spent', 'Practice calendar', 'Progress', 'Improvement forecast', 'Recent runs', 'Analyze']) assert.ok(textOf(host).includes(x), `missing "${x}"`);
  assert.ok(host.querySelectorAll('rect').filter((r) => r.classList.contains('cal')).length >= 100, 'the calendar has a cell per day');
  assert.equal(host.querySelectorAll('tr').length, 3);
  host.byText('Analyze', 'button')!.click();
  assert.ok(textOf(host).includes('Run analysis') && textOf(host).includes('Replay'));
  view.leave();
});

test('Settings: the typing guide can be switched off in parts', () => {
  let s = structuredClone(DEFAULT_SETTINGS);
  const host = el();
  new SettingsView(host as never, { get: () => s, update: (n) => { s = n; } }).render();
  assert.ok(textOf(host).includes('Typing guide'));
  const row = (label: string) => host.querySelectorAll('.switchrow').find((r) => r.textContent.includes(label))!.children[0] as FakeEl;
  const kb = row('on-screen keyboard'); kb.checked = false; kb.dispatch('change');
  assert.equal(s.guide.keyboard, false); assert.equal(s.guide.hands, true);
  const hands = row('the hands'); hands.checked = false; hands.dispatch('change');
  assert.deepEqual(s.guide, { keyboard: false, hands: false });
  assert.equal(s.sound.profile, 'thock', 'other settings are untouched');
});

test('Today sessions show the keyboard guide too', async () => {
  const { ctx } = await todayCtx();
  const host = el();
  const today = new TodayView(host as never, ctx as never);
  today.startFree('wordlist');
  assert.ok(host.querySelectorAll('.kkey').length > 40 && host.querySelector('.kbguide'));
  today.reset();
});
