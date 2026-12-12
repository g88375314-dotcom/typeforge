# TypeForge

A self-learning, adaptive typing trainer. Standalone PWA: no backend, no accounts, no telemetry.
All data stays on your device. The core adaptive engine is fully local; Claude is an optional add-on (Stage 7).

## Status (build order)
| Stage | Scope | Status |
|-------|-------|--------|
| 1 | Input capture, metrics, typing view | **Done** |
| 2 | Learner model + storage | **Done** (this release) |
| 3 | Placement test + report | **Done** (this release) |
| 4 | Text generator, skill graph, planner, bandit, redesign, typing sounds | **Done** (this release) |
| 5 | Rating, levels, XP, streaks, achievements, ghost races, anti-cheat, leaderboards, share cards | **Done** (this release) |
| 6 | Modes, games, analytics, heat maps, replay, layouts/languages | **Done** (this release) |
| 7 | Optional Claude integration | Pending |
| 8 | Polish, a11y, PWA/offline, simulated-typist tests, docs | Pending |

## Run it
```bash
npm install
npm run dev        # http://localhost:5101 (fixed port; this project always uses 5101, preview 4101)
npm test           # 201 tests (Node's built-in test runner, no extra deps)
npm run build      # typecheck + production build with strict CSP
npm run build:data # regenerate src/data/words.ts and ngrams.ts from data/words.txt
npm run preview
```

### ChromeOS (Linux / Crostini)
1. Settings → About ChromeOS → Developers → turn on **Linux development environment**.
2. In the Linux terminal: `sudo apt update && sudo apt install -y nodejs npm` (Node 20+ recommended; if the apt version is old, use `nvm`).
3. `cd typeforge && npm install && npm run dev`, then open `http://localhost:5173` in Chrome. Crostini forwards localhost automatically.

## Stage 1 feature map
| Spec item | Where | Status |
|-----------|-------|--------|
| keydown/keyup timestamps, key, `event.code`, char, modifiers, expected char | `src/ui/typingView.ts` (capture) → `src/input/session.ts` | Done |
| latency, dwell, flight | `TypingSession.base / keyUp` | Done |
| substitution, omission, insertion, transposition | `alignTexts` in `src/input/classifier.ts` | Done |
| adjacent / same-finger / wrong-hand / double-letter / shift / punctuation-number / layout confusion | `classifyKeystroke` | Done |
| backspace corrections, correction speed | `TypingSession.backspace`, `Metrics.correctionMs` | Done |
| raw vs net accuracy | `computeMetrics` | Done |
| gross, net, effective WPM, consistency, rhythm, burst, errors/100, fatigue drift | `src/analytics/metrics.ts` | Done |
| ignore paste/drop/synthetic events, held keys, IME composition | `typingView.bind`, `session.keyDown/composition` | Done |
| error behaviour (continue / stop), backspace rules | `SessionOptions` | Done |
| never lag the cursor | O(1) event handler; changed-span restyle only; caret moved once per rAF | Done |
| strict CSP | `vite.config.ts` (production build) | Done |
| keyboard layouts | QWERTY (US) only so far; `makeLayout()` is ready for the rest | Stage 6 |
| on-screen keyboard, sounds, themes beyond auto light/dark | | Stages 6 and 8 |

## Metric definitions (tunable)
- **Gross WPM** = (character keystrokes / 5) / minutes
- **Net WPM** = gross − uncorrected errors / minutes
- **Effective WPM** = net × rawAccuracy^`ACC_EXPONENT` (default 2)
- **Consistency** = 100·(1 − CV/1.5) over inter-key gaps (gaps > 2 s ignored)
- **Rhythm** = 100·(1 − (MAD/median)/0.75), robust to outliers
- **Burst** = fastest 10-key window with zero errors
- **Fatigue drift** = median-gap speed of 2nd half vs 1st half, in %

## Stage 2 feature map
| Spec item | Where | Status |
|-----------|-------|--------|
| Items tracked: keys (per finger), bigrams, trigrams, words, shift, punctuation, numbers, hand alternation, doubles, text type | `src/model/items.ts` | Done |
| Beta posterior + 90% credible interval, per-item error probability | `src/model/stats.ts`, `learner.ts` (`estimate`) | Done |
| Robust speed (median + MAD, outlier winsorizing), EWMA recency, trend slope, sample counts | `learner.ts` (`applyObs`, `estimate`) | Done |
| Population priors that shrink toward the user's data (per category and per finger) | `learner.ts` (`priorFor`, `PRIOR_*`) | Done |
| Weakness score = frequency × expected cost | `learner.ts` (`weaknesses`), `freq.ts` | Done |
| Mastery with Bayesian Knowledge Tracing | `src/model/bkt.ts` | Done |
| Forgetting curve + FSRS-style spaced repetition scheduler | `src/model/srs.ts`, `learner.ts` (`due`) | Done |
| Power-law learning curve, forecast, plateau detection | `src/model/curve.ts`, `learner.ts` (`curve`) | Done (strategy change on plateau comes with Stage 4 planner) |
| Error pattern clustering with plain-language names | `learner.ts` (`patterns`) | Done |
| Explainable "why this?" | `learner.ts` (`explain`), `src/ui/insights.ts` | Done |
| IndexedDB storage, multiple profiles | `src/storage/kv.ts`, `profiles.ts` | Done |
| Export / import JSON, delete everything | `profiles.ts` (`exportAll`, `importAll`, `deleteEverything`), `src/ui/app.ts` | Done |
| Simulated-typist proof that weaknesses are found | `tests/model.test.ts`, `tests/helpers/sim.ts` | First version (full harness in Stage 8) |

## Notes
- Only finished sessions of 10+ keystrokes with no automated input are learned from. Anti-cheat checks come in Stage 5.
- SRS constants are FSRS-style defaults, not the official trained weights. They are tunable in `src/model/srs.ts`.
- Word and n-gram frequencies are approximate until the Stage 4 bundled corpus replaces them.

## Stage 3 feature map
| Spec item | Where | Status |
|-----------|-------|--------|
| 10-stage placement (home row → alphabet by finger → bigrams/trigrams → words → capitals/punctuation → numbers/symbols → sentences → optional code or custom text → max-speed burst → slow accuracy pass) | `src/placement/pools.ts` | Done |
| Adaptive: after each line choose the next with the highest expected information gain per keystroke | `src/placement/engine.ts` (`infoPerKey`) | Done |
| Stop early when confident (a stage ends once its important items have tight speed estimates; stages are skipped on retake) | `engine.ts` (`stageConfidence`, `SE_DECIDED`) | Done |
| Bayesian priors that shrink toward the user's data | `src/model/learner.ts` (Stage 2) | Done |
| Skippable, re-takeable, stop-any-time | `src/ui/placementView.ts`, `engine.ts` (`skipStage`, `stopNow`) | Done |
| Report: starting rating, WPM, accuracy, per-finger heat, keyboard heat map, weakest keys/pairs/patterns, strengths, course plan with time estimate | `src/placement/report.ts`, `plan.ts`, `src/ui/heatmap.ts` | Done (rating is provisional until Stage 5; plan is a preview until Stage 4) |
| Keyboard layout detection (QWERTY, AZERTY, QWERTZ, Dvorak, Colemak) + user confirmation | `src/input/layoutDetect.ts`, `layouts.ts` | Done |
| Physical keyboard type (ANSI / ISO / JIS) | `layoutDetect.ts` (`detectFromLayoutMap`) | Done where the browser exposes it (Chrome does) |
| Urdu / Arabic / Hindi | `layoutDetect.ts` recognises the script and tells the user | Detection only. Native-script courses and layout tables arrive in Stage 6 |
| Layout-aware error classification | `classifier.ts` + `layouts.ts` | Done |
| Placement result and layout saved per profile (and in export/import) | `src/storage/profiles.ts` | Done |

### How the placement test chooses what to ask
For every candidate line, the engine counts the skill items it would exercise (keys, fingers, pairs, words, symbols). Typing a line adds evidence, and for each item the Gaussian-approximation information gain is `0.5 * ln((N + c + 1) / (N + 1))` for the error rate plus the same form for speed, weighted by `log(1 + frequency)`. It picks the line with the highest total per keystroke. A stage ends when most of its high-frequency items have a relative speed standard error under 10%, or at its item cap.

### Notes
- Placement lines train your learner model (that is the point), but are not added to the Practice session history.
- The 6 to 10 minute target: simulated typists finish in 24 to 28 lines (about 4 to 6 minutes of typing plus reading time). A retake is shorter.

## Stage 4 feature map
| Spec item | Where | Status |
|-----------|-------|--------|
| Bundled frequency-ranked word list + n-gram data, with generation scripts | `data/words.txt`, `scripts/build-data.mjs` → `src/data/words.ts`, `ngrams.ts` | Done (1,186 words) |
| Offline targeted text generator: real words, pseudo-words, sentences, paragraphs, quotes, numbers, symbols, code (JS/Python/SQL/HTML/CSS/shell), custom text, key drills | `src/generator/generate.ts` | Done |
| Text scored for target density, difficulty and readability before it is shown; poor candidates rejected | `src/generator/score.ts`, `targets.ts` | Done |
| Skill graph with prerequisites (home row → alphabet → capitals/punctuation/numbers/symbols → pairs/words/sentences → speed/code/blind/endurance) | `src/curriculum/graph.ts` | Done (numpad node shows "coming later" until Stage 6) |
| Session planner: warm-up, weak spots, spaced-repetition reviews, new material at the edge, real text, cool-down; re-planned after every exercise | `src/curriculum/planner.ts` (`SessionRunner`) | Done |
| Multi-armed bandit (Thompson sampling) over weak items | `src/curriculum/bandit.ts` | Done |
| Productive-struggle difficulty (90-95% accuracy zone), live pacing hint, fatigue detection and break suggestion | `src/curriculum/difficulty.ts` | Done |
| Lesson types: finger-position, accuracy (speed locked), speed (accuracy relaxed), rhythm/metronome, burst, bigram, trigram, word list, sentences, paragraph, error-correction, numbers, symbols, code, blind | `src/curriculum/lessons.ts` | Done (blind = text hides when you start; "hidden keyboard" arrives with the on-screen keyboard in Stage 6) |
| Course map (completed / in progress / recommended / available / locked) with "Why this next?" | `src/ui/courseView.ts` | Done |
| Override the plan: pick any lesson or skill, set a goal (e.g. 60 WPM at 97%), focus areas, daily time | `src/ui/todayView.ts` | Done |
| Modern redesign in the four-colour palette, light and dark | `src/ui/styles.css`, `app.ts` | Done |
| Typing sounds: four profiles + off, volume, key-release sound, optional error cue, metronome | `src/audio/synth.ts`, `engine.ts`, `src/ui/settingsView.ts` | Done |

### How the plan chooses what to practise
1. **Weak spots**: every item gets a Thompson draw from its error-rate and speed posteriors. The highest draws win, so confident weaknesses come first and uncertain items still get explored. Which lesson type is used depends on the item (accuracy drill for error-heavy keys, finger drill for slow keys, pair drills for letter pairs, and so on).
2. **Reviews**: spaced repetition returns skills just before predicted recall falls to 90%.
3. **New material**: the in-progress skill-graph node with the lowest mastery, otherwise the recommended one. A node completes at 85% mastery, and speed nodes also need an absolute pace.
4. **Difficulty**: accuracy of 97%+ pushes difficulty up, 90-95% holds it, below 86% (or heavy backspacing) eases off, and two bad exercises in a row ease off harder.

### How the typing sound works (and why it does not lag)
- Sounds are built from layers: a filtered-noise click, damped low sine "thock" resonances and faint plate pings. Six variants per sound are rendered once, then each key press only starts a pre-rendered buffer with a tiny random pitch and gain change, so no two strokes are identical.
- The click is the **first** thing the key handler does, before session logic or any DOM work. The audio context uses the smallest buffer the device supports (`latencyHint: 'interactive'`). Buffers are rendered in 6 ms slices so the page never stalls, and at most 24 sounds can play at once.
- Browsers only start audio after you press a key or click, so the very first keystroke after opening the app may be silent while the audio context starts.
- Remaining latency is set by your device's audio hardware; Settings shows the figure the browser reports.

### Tuning
Sound voicing lives in the `VOICE` table of `src/audio/synth.ts`; the difficulty zone is `ZONE` in `difficulty.ts`; phase time shares are `SHARE` in `planner.ts`; graph completion thresholds are in `graph.ts`.

### Known limits (Stage 4)
- Everything in the UI was exercised through a fake DOM and the engines through unit tests, but not yet in a real browser by me. Please report anything that looks off.
- Word data is a 1,186-word list written for this project, so very rare words are not represented. Stage 8 documents how to swap in a bigger corpus via `data/words.txt`.
- The first session of the day always starts from your model's current estimates; the "daily streak" and ratings come in Stage 5.

## Stage 5 feature map
| Spec item | Where | Status |
|-----------|-------|--------|
| Glicko-style rating with a rating deviation, harder to inflate on easy text, rewards consistency, penalises sloppy runs | `src/ranking/rating.ts` | Done |
| Tier ladder (Novice → Apprentice → Skilled → Expert → Master → Grandmaster) with divisions III/II/I | `rating.ts` (`levelName`, `levelFloor`) | Done |
| Level-ups need sustained performance, not one lucky run | `rating.ts` (`stepLevel`, `SUSTAIN = 5`) | Done |
| XP and XP levels | `rating.ts` (`sessionXp`, `xpLevel`) | Done |
| Per-skill ratings on a radar (accuracy, speed, rhythm, endurance, symbols, numbers, code) | `engine.ts` (`skillView`), `src/ui/charts.ts` | Done |
| Personal bests, daily and weekly goals, streaks | `engine.ts`, `state.ts` | Done |
| 31 achievements and badges | `src/ranking/achievements.ts` | Done |
| Ghost race against your own best/last run and against a calibrated bot | `src/ranking/ghost.ts`, `src/ui/raceView.ts` | Done |
| Local-only leaderboards | `src/ranking/leaderboard.ts` | Done (profiles on this device) |
| Shareable result cards generated as images, no server | `src/ranking/card.ts`, `progressView.ts` | Done (rank card, personal best, latest result) |
| Anti-cheat: impossible speeds, machine-regular timing, automation, paste-like input | `src/ranking/anticheat.ts` | Done (flagged runs are excluded from rating, XP, bests and achievements, and explained to the user) |

### How the rating works
Each finished text becomes a **performance rating**: effective WPM (already penalised by errors) ÷ a difficulty factor (`1.15 − 0.3·difficulty`, so easy text is worth less), × a consistency factor (0.94 to 1.06) and a sloppiness factor, then mapped to the rating scale (`400 + 22·WPM`). The current rating is then a Bayesian blend of what we believed (rating ± deviation) and the new measurement (its noise shrinks with text length). Deviation shrinks with every session, grows while you are away (`12·√days`), and a single outlier is winsorised, so one lucky run cannot move you far. Speed-locked and cool-down lessons earn XP and accuracy skill but do not move the speed rating.

### Promotion rule
Your level only changes after **5 qualifying sessions in a row**: rating minus half the deviation must stay above the next level's threshold (or, for demotion, rating plus half the deviation below your current threshold minus a 25-point cushion). A single bad or lucky session resets the count.

### Anti-cheat thresholds (`LIMITS` in `anticheat.ts`)
Net speed above 260 WPM or burst above 320 WPM; median key gap under 28 ms; timing variation (CV) under 0.05 over 25+ keys; 30% or more of keys arriving within 3 ms; 30+ keys with no key releases recorded; or any blocked automated event. Humans typically show a timing CV of 0.3 to 0.7.

### Offline content variety
The offline generator now remembers what it showed you (last 120 texts, per profile) and avoids repeating recent sentences and quotes. The sentence bank grew to about 90, quotes to 32, and sentence templates to 16. For genuinely unlimited, personalised and topic-based text, see Stage 7 (optional Claude integration).

### Known limits (Stage 5)
- Rating constants are heuristics tuned with simulated typists. They need a few weeks of real use to validate; they live at the top of `rating.ts`.
- "Copy image" depends on the browser's clipboard-image support; "Download PNG" works everywhere.
- Leaderboards compare only the profiles on this device.
- Calendar days use your device's local time zone.

## Stage 6 feature map
| Spec item | Where | Status |
|-----------|-------|--------|
| Timed tests (15 s, 30 s, 1, 3, 5 min), word-count tests, quote mode, zen mode | `src/modes/modes.ts`, `src/ui/typingView.ts` | Done |
| Custom text, and file import (text, Markdown, HTML, EPUB, PDF) with a saved reading position (Library) | `src/library/import.ts`, `store.ts` | Done (PDF is best-effort, see limits) |
| Code mode (JS, Python, SQL, HTML, CSS, shell), multi-line | `modes.ts`, `src/data/corpus.ts` | Done |
| Numbers-only and numeric keypad mode | `modes.ts`, `layouts.ts` (`NUMPAD`) | Done (the keypad needs a keyboard that has one) |
| Typing games: falling words, survival, speed race (bot pack) | `src/games/falling.ts`, `src/ui/fallingView.ts`, `raceView.ts` | Done |
| Live on-screen keyboard with finger colours and next-key highlight, hands, posture tips | `src/ui/keyboardGuide.ts` | Done (toggle in Settings) |
| Post-session analysis: error heat map, per-finger speed/accuracy, slowest and most error-prone pairs, rhythm graph, WPM over time, replay with mistakes marked | `src/analytics/session.ts`, `src/ui/analysisView.ts` | Done |
| Long-term analytics: progress charts, improvement forecast, time spent, calendar heat map, weekly summary | `src/analytics/longterm.ts`, `src/ui/insightsView.ts` | Done |
| Languages: English, Roman Urdu, Urdu, Arabic, Hindi, Spanish, French, German, with RTL support and layout-aware drills | `src/data/languages.ts`, `layouts.ts`, `typingPad.ts` | Done (starter packs, see limits) |
| Layouts: QWERTY, AZERTY, QWERTZ, Dvorak, Colemak, Spanish, Arabic (101) and a layout read from the browser | `src/input/layouts.ts` (`layoutFromMap`) | Done |

### Languages and layouts
- **Roman Urdu** is Urdu written with English letters, so it uses your normal keyboard.
- **Urdu and Hindi** need your ChromeOS keyboard switched to that language (Settings, Keyboard and inputs). TypeForge then asks the browser which character each physical key produces (`navigator.keyboard.getLayoutMap()`, Chrome), so it does not need a hand-written table for every layout. **Arabic** also has a built-in layout table.
- Right-to-left languages are drawn right to left, with the caret on the correct side.
- Weak-spot targeting works for any script because items are tracked by character and the finger that owns the physical key.

### Importing a book
Open Practice, then Library, then "Import a book or document". Text, Markdown, HTML and EPUB files work well. PDFs work when they contain real text with standard fonts. Your position is saved after every passage. Everything stays on the device.

### Typing games
Falling Words (3 lives, speeds up every 8 words), Survival (one life, the pace keeps rising) and the bot pack race. Games earn XP, count as practice time for your streak and goals, and unlock three badges, but never change your rating.

### Known limits (Stage 6)
- **PDF import** is best-effort: it reads simple text PDFs. Scanned pages and PDFs whose fonts use custom encodings cannot be read without a full PDF engine (which cannot be bundled offline here). TypeForge says so and suggests exporting to text. Use EPUB or text for books where you can.
- **Urdu, Hindi and Arabic** texts are small starter packs (about 60 words and 8 to 10 sentences each). Stage 7 (Claude) can write unlimited text in any of them.
- **Hindi** typing depends on your input method; conjunct letters are typed as their separate characters (consonant, virama, consonant), which is how InScript works.
- **Arabic layout** models the base layer, the hamza letters and the Arabic question mark; other Shift-layer diacritics are not modelled.
- **Numeric keypad mode** needs a physical keypad; most Chromebooks have none.
- **Not yet built (Stage 8):** themes beyond light/dark/auto, font and caret choices, reduced-motion and high-contrast and dyslexia modes, custom shortcuts, practice reminders and notifications, installable offline PWA.
- The screens were tested through a simulated browser, not a real one; please report anything that looks off.
