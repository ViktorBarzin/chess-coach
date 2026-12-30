# Implementation Plan: Training

**Branch**: none, `main` | **Date**: 2026-12-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/002-training/spec.md`

## Summary

Training is built as pure functions in `src/domain/` that turn a Player's Drills, Answers and Focus into today's Session, judge each move, and replay FSRS over a Drill's Answers. The same functions run in the browser (the Session is built and played on the device, which is what 004 needs) and on the server (reminders, Progress counts). The server adds three things: the lichess puzzle table, the Drill list it derives from Mistakes and puzzles, and web push reminders. A Mistake Drill whose first move is Solved goes on as a Combination of up to 3 Player moves, judged from engine checks 001 stores and, once the Player leaves the engine line, by the device engine (docs/adr/0004). Every Drill ends in a Review the Player steps through by hand. Every page fits one phone screen.

## Technical Context

**Language/Version**: TypeScript 6 on Bun 1.5.0; browser code built by Vite

**Primary Dependencies**: from 001; added `ts-fsrs` pinned to one exact version (scheduler), `stockfish` npm package from nmrugg/stockfish.js, lite single-threaded build (Missed Wins play-out, about 1.7 MB, needs no cross-origin isolation), `web-push` (VAPID push from the jobs pod)

**Storage**: Postgres tables from 001 plus `drill`, `puzzle`, `push_subscription`, `reminder_sent`; Answers are `log_entry` rows of kind `answer`

**Testing**: `bun test` with happy-dom for domain and server; Playwright with `page.clock` for timers, and WebKit for the iOS checks

**Target Platform**: phones first; the engine runs in a Web Worker on the device

**Project Type**: web application

**Performance Goals**: verdict on each Try within 500 ms of the move (`outcome.instant-verdict`), within 1 s when the device engine judges a Combination move (`outcome.combination-verdict`); no layout shift through a Drill (`outcome.no-layout-shift`); every page within 390 by 844 (`outcome.one-screen`); Session build under 50 ms for 2,000 Drills on a mid-range phone

**Constraints**: every rule that decides a verdict, a grade or a date runs identically on device and server; no network call between a move and its verdict

**Scale/Scope**: about 1,500 Mistake Drills per Player after a Backfill; puzzle table of about 1 to 2 million rows after filtering

## Constitution Check

Constitution is the unfilled template; the gates of plan 001 apply. Pass: default stack, one TypeScript copy of the rules, tests per scenario, no paid services (lichess puzzles are CC0, web push is free).

## Design

### Drill identity

Drill IDs are made from their source, so the device and the server name a Drill the same way with no round trip:

| Kind | ID | Source |
|---|---|---|
| Mistake Drill | `m:<game_id>:<ply>` | `mistake` row with `ready = true` (`drill.from-mistake`) |
| Puzzle Drill | `p:<lichess puzzle id>` | `puzzle` row; the server's `drill` row is created by the first Answer it receives |
| Opening Drill | `o:<colour>:<position key>:<uci>` | Repertoire move (003) |

The server keeps a `drill` row per Player and Drill with `added_at`, `area` and `retired_at`, so the device mirror (004) can list them and retire them when a Game or Repertoire move goes away.

### Scheduler (`src/domain/scheduler.ts`)

```ts
type Grade = "again" | "hard" | "good";
type AnswerFact = { id: string; drillId: string; madeAt: string; grade: Grade };
function replay(answers: readonly AnswerFact[]): { due: Date; state: CardState }; // sorted by (madeAt, id) inside
function isDue(answers: readonly AnswerFact[], at: Date): boolean;
```

`replay` folds `ts-fsrs` `next(card, madeAt, grade)` from `createEmptyCard(firstMadeAt)` with fixed parameters: `request_retention 0.9`, `enable_fuzz false`, `enable_short_term true` (`schedule.fsrs`, `schedule.same-result`). Fuzz off and a fixed sort make the result a function of the Answers alone. A Drill with no Answers is new, not due. `ts-fsrs` is pinned exactly and `SCHEDULER_VERSION` is a constant tested against a golden file of 500 Answer sequences, so an upgrade that moves any date fails CI.

### Session (`src/domain/session.ts`)

```ts
function buildSession(input: {
  day: LocalDay; drills: DrillInfo[]; answers: AnswerFact[]; focus: Candidate | null;
  newLimit: number; secondsPerDrill: number; budgetSeconds: 900; puzzles: PuzzleInfo[];
  rating: number; seed: string; more: number; previous?: SessionItem[]; currentId?: DrillId | null;
}): SessionPlan;   // ordered Drill IDs with reasons: "due" | "new" | "focus" | "retry"
function sessionInput(facts: TrainingFacts, day: LocalDay, opts: {seed; more; answers?; previous?; currentId?}): SessionInput;
```

The device and the reminder job both build the input with `sessionInput`, so the Session screen and the reminder's "n Drills due" count the same Session. It takes `secondsPerDrill` from the Answers made before `day.start`, so answering does not resize the Session during the day. Time zone reads (`localDay`, the week, the reminder window) share `src/domain/time-zone.ts`.

The types live in `src/domain/training-types.ts`. `seed` (the Player's id) orders the puzzle pick, so it is stable without storage. `more` counts how often the Player asked for more today (`session.more`); each ask adds one more budget of Focus extras.

The plan is derived, never stored: due Drills as of the start of today, most overdue first; new Drills up to `newLimit` minus those already introduced today, newest Game first and the Focus first; then Focus extras, own Mistakes before puzzles; filled until `budgetSeconds` (`session.*`). A Drill whose first Answer today is Again is appended once as `retry` (`session.retry-missed`); the retry counts as answered from that Drill's second Answer today, so getting it right keeps the item. Which Drills are in is decided from the Answers made before today, so answering never reshuffles the list, and a Drill answered today always stays in, even over the budget. With no Focus the fill items carry the reason `new`; with a Focus they carry `focus`. Rebuilding after new Drills arrive keeps answered and current Drills in place and inserts the new ones after the current Drill (`firstrun.mistakes-join`). The Session page builds the plan as data arrives but shows the plan it held when the current Drill started, and switches to the newest one when the Player taps Next (`session.changes-between-drills`). Today `src/components/session/use-training-session.ts` moves off the current Drill as soon as another tab's Answer for it arrives; that check moves to the pick of the next Drill, so the Drill on the board stays until it ends and both tabs' Answers are kept. `secondsPerDrill` is the median time of the Player's last 200 Answers, 40 s with none. Opening lines from 003 enter as one item per line, costed at 4 s per Player move.

### Solve (`src/domain/solve.ts`)

Judging a move and grading a Drill are two steps. The judges say whether one Try is right; `gradeDrill` turns the whole attempt into the Answer's grade.

- Mistake Drill: `judgeMistake(moveEvals, played)` finds the best move's win chance and the played move's from the `move_eval` rows mirrored with the Drill; the Try is right when the gap is at most 5 points, and `best` says whether it was the best move (`solve.within-5-points`).
- Puzzle Drill: `judgePuzzleStep` checks one Try against the solution move of the current step; the app plays the replies; a mate in one on the last move also counts (`solve.puzzle-moves`).
- `gradeDrill(attempt)` is pure, in `src/domain/solve.ts`:

  ```ts
  type Attempt = {
    wrongTry: boolean;          // the first Try at some step was wrong; for a Combination, at the first move
    shown: boolean;             // Show answer; for a Combination, at the first move
    timedOut: boolean;          // Time Trouble clock at zero; for a Combination, at the first move
    hints: 0 | 1 | 2;           // the most Hint steps used at any step; for a Combination, at the first move
    best: boolean;              // every move found was the best or the solution's; for a Combination, the first move
    playout?: "reached" | "failed";
    combo?: {                   // only for a Mistake Drill that went on as a Combination
      asked: 2 | 3;             // Player moves the Combination asked for, the first included
      slipAt: 2 | 3 | null;     // the first later move with a wrong first Try, a Hint, Show answer or the clock at zero
      slip: "wrong" | "hint" | "shown" | "clock" | null;
      offLine: boolean;         // the Player left the engine line
    };
  };
  function gradeDrill(a: Attempt): { solved: boolean; grade: Grade };
  ```

  `again` when `wrongTry`, `shown`, `timedOut` or `playout === "failed"`; else `hard` when `hints > 0`, not `best` or `combo.slipAt !== null`; else `good` (`solve.first-try`, `schedule.grades-tries`, `combo.grade`). `solved` is false for `again`, and also when `combo.slip` is `wrong`, `shown` or `clock`; a `hint` slip keeps it true. Keeping the first move's fields as they are means every Answer without `combo` grades exactly as before. One table test covers every combination.
- Drill player state (`src/client/drill-player/`): `{start, step, board, hints, wrongTry, shown, answered, moves}`, where `moves` is every half-move on the board from `start`, the Review's list. A wrong Try is shown for one frame, then the board is set back to the position before it with "Not the best move. Try again." (`solve.wrong-try`). For a Puzzle Drill that is the position at the current step; the found moves stay. Hint step 1 highlights the from-square of the right move, step 2 adds the to-square; the right move is the top-scored move in `move_eval` (the move `judgeMistake` judges best, not `position_eval.best`, which comes from a different search) or the step's solution move; a new step clears the marks (`solve.hint`). Reset sets the board to `start` and `step` to 0 and clears the Hint marks; it keeps `hints` and `wrongTry` (`solve.reset`). Show answer sets `shown` (`solve.show-answer`).
- The Answer is appended to the log once per showing, at the moment its grade is final: at the first wrong Try (`again`), at Show answer, at clock zero, or when the Drill is found, after the play-out for Missed Wins (`answer.one-per-showing`, `answer.when-final`). The Drill then counts as answered for the Session, so leaving and coming back cannot undo a wrong Try, but it stays on screen until the Player ends it and taps Next. Tries after the Answer is saved write nothing.
- Show answer at the first move of a Mistake Drill plays `bestMoveScore` from the board and ends the Drill; in a Puzzle Drill it sets the board to the solution's last position at once, with no playback (`solve.show-answer`). Either way the Review opens (below). The move from the Game and its chess.com link show in the verdict (`drill.game-context`).

### Combination (`src/domain/combination.ts`, `src/client/drill-player/`)

The mirror carries each Mistake's checks with its Drill (004 `mirror.combination`): `MistakeDrillView.combination?: {length, steps: {step, reply, fen, lineMove, moveEvals}[], tailPv}`, absent until the `combination` row exists. With it absent, or `length = 1`, the Drill asks only for the first move, as today (`combo.checks-pending`).

The pure part, `src/domain/combination.ts`, holds the line and the judging:

```ts
type ComboPosition =
  | { on: "line"; step: 2 | 3; fen: string; moveEvals: MoveScore[] }   // judged by judgeMistake
  | { on: "device"; step: 2 | 3; fen: string };                         // judged by the device engine
// replies[i] is the opponent's move after played[i]; needed once the Player left the line.
function nextPosition(view: MistakeDrillView, played: string[], replies?: string[]): ComboPosition | "end";
```

`played` is the Player's moves so far in this showing. While every one equals the line (the first equals `bestMoveScore`, each later one the step's `lineMove`), the next position is the stored step with its `reply`; once one differs, the position is `device` and the device engine supplies the reply. `"end"` comes after `asked` Player moves, when the stored line ends, or when the game is over (`combo.after-first-move`). The Combination asks for `min(3, length)` moves on the line; off the line it asks for 3 unless the game ends first.

Device judging (`src/client/drill-player/device-judge.ts`): when a `device` position appears, the engine starts a search of it at `JUDGE_NODES` (100,000, the play-out's judge budget) while the Player thinks, which gives the best move for Hint and Show answer. A Try is right when the win chance of the search's score (the best move's) minus the win chance after `played`, searched at `JUDGE_NODES`, is at most 5 points (`judgeDeviceMove` in `device-judge.ts`; `combo.within-5-points`, `combo.off-line`). So a Try costs one search, not two, which keeps the verdict within `outcome.combination-verdict`. After a right move the engine's reply is the best move of a `JUDGE_NODES` search of the new position. When the engine is not ready, the board waits for it with the status "Thinking..." in the status line; when it fails or cannot start, the Combination ends at the Player's last right move with that Attempt (`combo.off-line`).

Player state per showing adds `comboStep` (1 to 3) and `stepTried: Map<step, "right" | "wrong" | "hint" | "shown">`, the first outcome at each move number; Reset keeps it and replays from `start` (`combo.reset`); a wrong Try at a later move goes back to the position before it (`combo.wrong-try`); Hint marks the step's best move in two taps (`combo.hint`); Show answer at a later move plays the step's best move, then the reply (`combo.show-answer`). The Answer is saved as soon as its grade is final (`answer.when-final`): for a first-move wrong Try or Show answer at once, as today; at the first slip at a later move when no play-out can follow; else when the Combination ends, or after the play-out. A showing left before that writes nothing and starts again from `start`. The verdict for a Hard Combination is "Your first move was right, but not every move after it, so this counts as Hard." (`combo.verdict`).

### Review (`src/client/drill-player/review.tsx`)

`Review({start, moves, drillLength, continuation})` (`ReviewLine`; `continuation` is "pending" while the device engine searches and null for a Puzzle Drill or an Opening Drill line), shared by Mistake, Puzzle and Opening Drills (003 `opening-drill.review`). It keeps an index `at` into `moves ++ continuation`, starting at `drillLength`, the final position (`review.at-end`). Back and Forward change `at` by one (`review.step`); Replay sets `at = 0` (`review.replay`). Only a tap changes `at`, and a move is animated only when Forward plays it; jumps (Back, a tap on the list, Replay) set the position without animation. Forward stops at the end of `continuation`. `continuation` is, in order: the stored `tail_pv` when the final position is the line's (Combination on the line), the stored `pv` after the best move when the Drill asked for one move and the final position follows it, else the device engine's line from the final position at `JUDGE_NODES`, cut to 8 half-moves and filled in when it arrives; a Puzzle Drill and an Opening Drill line have none (`review.continuation`). The move list shows SAN chips, the chip at `at` highlighted and a divider before the continuation (`review.move-list`). The verdict names `bestMoveScore` when the Player's first move was right but not best (`review.best-named`). Next sits below the row in every Review state (`review.next`). This replaces the timed `LINE_STEP_MS` playback and `linePositions` replay.

### Focus play rules (`src/client/drill-player/`)

| Focus | Rule | Where |
|---|---|---|
| Rushed Moves | board takes no move for 5 s, countdown ring; the wait starts again after each taken-back wrong Try and each Reset | `focus-rule.rushed-wait`, `focus-rule.rushed-each-try` |
| Time Trouble | 10 s clock per move to find, kept across Tries, Hints and Resets; at zero the Answer is `again` with `timedOut` and the line plays | `focus-rule.time-trouble-clock`, `focus-rule.clock-across-tries` |
| Missed Wins | after a Solving move (a right first Try, with or without a Hint) whose resulting win chance is at or above the winning line, play-out against Stockfish lite in a Web Worker: engine replies at 300 ms per move, judged by the same engine at 100,000 nodes through `winChance`; Solved at 90% within 15 Player moves | `focus-rule.missed-wins-playout` |
| Rushed Moves, Combination | the 5 s wait runs again before each later move, after the reply has been played | `combo.rushed-each-move` |
| Time Trouble, Combination | one clock per Drill: 10 s, plus 10 s when each later move starts; paused from the Player's right move until the reply is on the board and while the device engine judges; zero at a later move ends the Drill as a `clock` slip, graded Hard | `combo.clock-whole` |
| Missed Wins, Combination | the qualification is judged on the first move, as today; the play-out starts from the Combination's last position after it ends, 15 moves from there | `combo.playout-after` |
| a game phase | Focus extras filtered by `phase` in `buildSession` | `focus-rule.phase-filter` |

Rules apply to Mistake and Puzzle Drills only (`focus-rule.not-openings`). The rule in effect is part of the Answer.

### Answers

An Answer is a `log_entry` of kind `answer` with payload `{drillId, moves, ms, solved, grade, rule, timedOut?, wrongTry?, hints?, shown?, playout?: {moves, peakWin}, combo?: {asked, slipAt, slip, offLine}}` (`combo` for `answer.combination`), validated with zod where it enters the server (`answer.records`). `wrongTry`, `hints`, `shown` and `combo` are optional, so every Answer already in the log still parses; the server's strict schema learns them in the same release as the client that writes them. `ms` stays the time to the first Try, so `secondsPerDrill` keeps its meaning. Writing it on the device and sending it are 004's protocol; the rows are never updated (`answer.immutable`).

### Puzzles

- A monthly pg-boss cron `puzzles.import` streams `https://database.lichess.org/lichess_db_puzzle.csv.zst`, keeps puzzles with `Popularity >= 80`, `NbPlays >= 500` and rating 600 to 2,800, and upserts them by `PuzzleId` (`puzzle.source`).
- `src/domain/puzzle-themes.ts` maps candidates to lichess themes: `opening`, `middlegame`, `endgame` to the themes of the same names; Missed Wins to `advantage`, `crushing`, `mateIn2` to `mateIn5`; Time Trouble to `short` and `oneMove`; Rushed Moves to `defensiveMove`, `quietMove`, `intermezzo` (`puzzle.match`). The mapping is a table with a test, not code branches.
- Selection: candidate theme, rating within 150 of `puzzle.player-rating`, not in the Player's seen set, ordered by a hash of `(player_id, puzzle_id)` so it is stable without storage (`puzzle.never-new-twice`).
- First run: before any Mistake is ready, the Session is built from puzzles across all themes (`firstrun.puzzle-session`); the Backfill bar from 001 sits above it.

### Reminders

- `push_subscription` holds endpoint and keys per device; the reminder time is a `setting` log entry (`reminder.opt-in`). The toggle and time picker are a reminders panel on the existing `/settings` page; there is no separate reminders route.
- A pg-boss cron each minute selects Players whose reminder time in their time zone fell in the last 5 minutes and who have no `reminder_sent` row for their local day, rebuilds today's Session from server data with `buildSession`, and sends `{"title":"chess-coach","body":"<n> Drills due"}` when it is not finished (`reminder.daily`, `reminder.skip-done`). Before sending it inserts `reminder_sent (player_id, day)` with on-conflict-do-nothing and sends only when the row is new: that is the once-per-local-day guarantee, and a minute the cron missed still catches up inside the 5-minute window. A 404 or 410 from the push service deletes the subscription and writes a setting `reminders = off` (`reminder.off`).
- On iOS the toggle checks `display-mode: standalone`; when false it shows the home-screen steps and the 16.4 note (`reminder.ios-install`).
- VAPID keys in Vault `secret/chess-coach` (`vapid_public_key`, `vapid_private_key`, `vapid_subject`), passed to the jobs pod.

### Layout (`layout.*`)

The layout rules live in this spec because the Drill page is where a scroll or a jump costs the most, and the Train pages are the most used; a separate layout spec would hold one section and be read with this one anyway. 001's Progress, Weakness and Focus pages and 003's Repertoire page follow the same `layout.*` requirements, and 003 states how its page fits (`opening-info.fits-screen`).

- **Shell** (`src/components/shell/`): the `_app` layout is a grid of `100dvh` with three rows: page header, page body (`min-height: 0; overflow: hidden`), and the tab bar with `env(safe-area-inset-bottom)` padding. The body never scrolls; a list longer than its panel scrolls inside the panel (`layout.no-scroll`).
- **Tabs** (`layout.nav-tabs`): Home `/`, Train `/session`, Repertoire `/repertoire`, Progress `/progress`, More `/more`. `/more` is a new route that lists Weakness, Focus and Settings; the Linked Account and sign-out sit in Settings. The tab of the current route is marked.
- **Drill page** (`layout.drill-arrangement`, mock "A. Club table", `~/.local/share/chat-images/2026-12-29/layout-mocks/A.html`): header with "Drill n of m" and a progress bar; prompt ("Find the best move for Black", "Find Black's next move"); the board, as wide as the screen and never taller than the space left; the status line, a fixed two-line box; the row of Hint, Reset and Show answer; in the Review the move list, the row of Back, Replay and Forward, and Next. Every button is at least 44 by 44 points (`layout.actions-reachable`).
- **No shift** (`layout.no-shift`): the Session page renders one `Chessboard` outside the per-Drill state, so a new Drill, the verdict and the Review change its position, not the element; the per-Drill state resets by a `key` on the state hook, not on the board. The status line and the move list have fixed heights and show empty space when empty. Counts change text in place.
- **Placeholders** (`layout.placeholders`): `BoardSkeleton` and `ControlsSkeleton` with the board's and the row's sizes replace every "Loading..." text on the app's pages.
- **Fonts** (`layout.system-fonts`): the system font stack; the mock's web fonts are not loaded.

## Project Structure

### Documentation (this feature)

```text
specs/002-training/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    ├── domain-api.md
    └── push.md
```

### Source Code (repository root)

```text
src/domain/
├── scheduler.ts  scheduler.test.ts  scheduler.golden.json
├── session.ts    session.test.ts
├── solve.ts      solve.test.ts
├── combination.ts combination.test.ts
└── puzzle-themes.ts
src/client/
├── drill-player/        # board, Focus rules, verdict, Combination, Review
├── shell/               # app grid, tab bar, skeletons (layout.*)
└── engine/              # Stockfish lite Web Worker wrapper
src/server/
├── drills.server.ts     # drill rows from mistakes and first puzzle Answers
├── puzzles.server.ts    # import and selection
└── reminders.server.ts
src/routes/_app/session.tsx  # path /session; reminders are a panel on /settings
src/routes/_app/more.tsx     # path /more: Weakness, Focus, Settings
public/engine/           # stockfish lite js + wasm, licence and source link
```

**Structure Decision**: extends the layout of plan 001; nothing new at the top level.

## Test strategy

Each test title starts with the spec number, the scenario ID and the requirement ID, for example `test("002 US1.3 solve.within-5-points: ...")`; scenario IDs repeat across specs, so 001's titles start `001 `. `bun run check:scenarios` (`scripts/check-scenario-tests.ts`) checks both specs; a pytest function is named `test_002_us1_3_...`.

| Scenarios | Test file | Layer |
|---|---|---|
| US1.1, US1.6, US1.7, US1.8 | `src/domain/session.test.ts` | Bun, pure |
| US1.2, US1.17 | `e2e/session.spec.ts` | Playwright, fixture Drills |
| US1.3, US1.4 | `src/domain/solve.test.ts` | Bun, fixture `move_eval` sets including the 5.0 and 5.1 point edges |
| US1.9 to US1.11, US1.16 | `src/client/drill-player/drill-player.test.tsx` and `e2e/session.spec.ts` | happy-dom and Playwright, a fixture Mistake Drill and a three-move puzzle |
| US1.14, US1.15 | `src/domain/solve.test.ts` (`gradeDrill` table) and `e2e/session.spec.ts` (reload after a wrong Try) | Bun and Playwright |
| US2.1, US2.2, US2.7, US2.8 | `e2e/focus-rules.spec.ts`, and `src/client/drill-player/drill-player.test.tsx` for US2.7 and US2.8 | Playwright with `page.clock`, happy-dom |
| US2.3, US2.4 | `e2e/missed-wins.spec.ts` | Playwright, real Stockfish lite, fixture won positions |
| US2.5, US2.6 | `src/domain/session.test.ts` | Bun |
| US3.1 to US3.3 | `src/server/puzzles.server.test.ts` | Bun, 1,000-row fixture CSV |
| US4.1, US4.2 | `e2e/first-run.spec.ts` | Playwright, fake engine finishes a Game mid-Drill; the new Drills join after Next |
| US4.3 | `src/domain/session.test.ts` | Bun |
| US5.1, US5.2, US5.4 | `src/server/reminders.server.test.ts` | Bun, fake push sender, fake clock and time zones |
| US5.3 | `e2e/reminders-ios.spec.ts` | Playwright WebKit, not standalone |
| US6.1, US6.2, US6.4 to US6.10 | `src/domain/combination.test.ts` and `src/client/drill-player/drill-player.test.tsx` | Bun and happy-dom, a fixture Mistake with a 3-move line, one ending in mate after move 2, one with no checks |
| US6.3 | `e2e/combination.spec.ts` | Playwright, real Stockfish lite, offline context, a fixture position with two right moves |
| US6.11 to US6.13 | `e2e/focus-rules.spec.ts` and `e2e/missed-wins.spec.ts` | Playwright with `page.clock`; real Stockfish lite for US6.13 |
| US7.1 to US7.7 | `src/client/drill-player/review.test.tsx` and `e2e/session.spec.ts` | happy-dom with fake timers (no move after 10 s), Playwright |
| US8.1, US8.2 | `e2e/layout.spec.ts` | Playwright at 390 by 844, Chromium and WebKit: `scrollHeight <= innerHeight` on every page with typical and largest fixture data |
| US8.3 to US8.5 | `e2e/layout.spec.ts` | Playwright: the board's and the row's `getBoundingClientRect` before and after each state, and the sum of `layout-shift` entries from a `PerformanceObserver` |
| US8.6 | `e2e/first-run.spec.ts` | Playwright, fake engine finishes a Game mid-Drill, and a second tab answers the Drill on the board |

`scheduler.golden.json` guards `schedule.same-result`. Outcomes `outcome.session-15min`, `outcome.due-solved-85` and `outcome.mistakes-replace-puzzles` are product events (`session.finished`, `answer.given`) in the telemetry pipeline; `outcome.reminder-on-time` is a Prometheus histogram of send delay. `outcome.one-screen` and `outcome.no-layout-shift` are the US8 e2e checks; `outcome.combination-verdict` is a timing in `e2e/combination.spec.ts` with the CPU throttled 4 times.

## Complexity Tracking

| Choice | Why needed | Simpler alternative rejected because |
|---|---|---|
| Session derived, never stored | One source of truth across devices (004) | A stored Session would need merging between devices |
| A Web Worker engine on the device | The Missed Wins play-out and Combinations off the engine line must work offline (004) | Server play-out needs a connection per move |
| The Review steps by hand | The Player reads the line at their pace (`review.*`) | Timed playback was too fast to follow and moved the board while the Player looked |
