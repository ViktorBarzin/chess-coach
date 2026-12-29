# Implementation Plan: Training

**Branch**: none, `main` | **Date**: 2026-12-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/002-training/spec.md`

## Summary

Training is built as pure functions in `src/domain/` that turn a Player's Drills, Answers and Focus into today's Session, judge each move, and replay FSRS over a Drill's Answers. The same functions run in the browser (the Session is built and played on the device, which is what 004 needs) and on the server (reminders, Progress counts). The server adds three things: the lichess puzzle table, the Drill list it derives from Mistakes and puzzles, and web push reminders.

## Technical Context

**Language/Version**: TypeScript 6 on Bun 1.5.0; browser code built by Vite

**Primary Dependencies**: from 001; added `ts-fsrs` pinned to one exact version (scheduler), `stockfish` npm package from nmrugg/stockfish.js, lite single-threaded build (Missed Wins play-out, about 1.7 MB, needs no cross-origin isolation), `web-push` (VAPID push from the jobs pod)

**Storage**: Postgres tables from 001 plus `drill`, `puzzle`, `push_subscription`, `reminder_sent`; Answers are `log_entry` rows of kind `answer`

**Testing**: `bun test` with happy-dom for domain and server; Playwright with `page.clock` for timers, and WebKit for the iOS checks

**Target Platform**: phones first; the engine runs in a Web Worker on the device

**Project Type**: web application

**Performance Goals**: verdict on each Try within 500 ms of the move (`outcome.instant-verdict`); Session build under 50 ms for 2,000 Drills on a mid-range phone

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

The plan is derived, never stored: due Drills as of the start of today, most overdue first; new Drills up to `newLimit` minus those already introduced today, newest Game first and the Focus first; then Focus extras, own Mistakes before puzzles; filled until `budgetSeconds` (`session.*`). A Drill whose first Answer today is Again is appended once as `retry` (`session.retry-missed`); the retry counts as answered from that Drill's second Answer today, so getting it right keeps the item. Which Drills are in is decided from the Answers made before today, so answering never reshuffles the list, and a Drill answered today always stays in, even over the budget. With no Focus the fill items carry the reason `new`; with a Focus they carry `focus`. Rebuilding after new Drills arrive keeps answered and current Drills in place and inserts the new ones after the current Drill (`firstrun.mistakes-join`). `secondsPerDrill` is the median time of the Player's last 200 Answers, 40 s with none. Opening lines from 003 enter as one item per line, costed at 4 s per Player move.

### Solve (`src/domain/solve.ts`)

Judging a move and grading a Drill are two steps. The judges say whether one Try is right; `gradeDrill` turns the whole attempt into the Answer's grade.

- Mistake Drill: `judgeMistake(moveEvals, played)` finds the best move's win chance and the played move's from the `move_eval` rows mirrored with the Drill; the Try is right when the gap is at most 5 points, and `best` says whether it was the best move (`solve.within-5-points`).
- Puzzle Drill: `judgePuzzleStep` checks one Try against the solution move of the current step; the app plays the replies; a mate in one on the last move also counts (`solve.puzzle-moves`).
- `gradeDrill(attempt)` is pure, in `src/domain/solve.ts`:

  ```ts
  type Attempt = {
    wrongTry: boolean;          // the first Try at some step was wrong
    shown: boolean;             // Show answer
    timedOut: boolean;          // Time Trouble clock at zero
    hints: 0 | 1 | 2;           // the most Hint steps used at any step
    best: boolean;              // every move found was the best or the solution's
    playout?: "reached" | "failed";
  };
  function gradeDrill(a: Attempt): { solved: boolean; grade: Grade };
  ```

  `again` when `wrongTry`, `shown`, `timedOut` or `playout === "failed"`; else `hard` when `hints > 0` or not `best`; else `good` (`solve.first-try`, `schedule.grades-tries`). One table test covers every combination.
- Drill player state (`src/client/drill-player/`): `{start, step, board, hints, wrongTry, shown, answered}`. A wrong Try is shown for one frame, then the board is set back to the position before it with "Not the best move. Try again." (`solve.wrong-try`). For a Puzzle Drill that is the position at the current step; the found moves stay. Hint step 1 highlights the from-square of the right move, step 2 adds the to-square; the right move is the top-scored move in `move_eval` (the move `judgeMistake` judges best, not `position_eval.best`, which comes from a different search) or the step's solution move; a new step clears the marks (`solve.hint`). Reset sets the board to `start` and `step` to 0 and clears the Hint marks; it keeps `hints` and `wrongTry` (`solve.reset`). Show answer sets `shown` (`solve.show-answer`).
- The Answer is appended to the log once per showing, at the moment its grade is final: at the first wrong Try (`again`), at Show answer, at clock zero, or when the Drill is found, after the play-out for Missed Wins (`answer.one-per-showing`, `answer.when-final`). The Drill then counts as answered for the Session, so leaving and coming back cannot undo a wrong Try, but it stays on screen until the Player ends it and taps Next. Tries after the Answer is saved write nothing.
- When the Drill ends (found, Show answer or clock zero), the board goes back to `start` and plays the stored best line (`position_eval.pv`, or only the judged best move from `bestMoveScore` when the line starts with another move) or the puzzle solution (`solve.line-on-end`), then shows the move from the Game with a chess.com link (`drill.game-context`). A wrong Try plays no line.

### Focus play rules (`src/client/drill-player/`)

| Focus | Rule | Where |
|---|---|---|
| Rushed Moves | board takes no move for 5 s, countdown ring; the wait starts again after each taken-back wrong Try and each Reset | `focus-rule.rushed-wait`, `focus-rule.rushed-each-try` |
| Time Trouble | 10 s clock per move to find, kept across Tries, Hints and Resets; at zero the Answer is `again` with `timedOut` and the line plays | `focus-rule.time-trouble-clock`, `focus-rule.clock-across-tries` |
| Missed Wins | after a Solving move (a right first Try, with or without a Hint) whose resulting win chance is at or above the winning line, play-out against Stockfish lite in a Web Worker: engine replies at 300 ms per move, judged by the same engine at 100,000 nodes through `winChance`; Solved at 90% within 15 Player moves | `focus-rule.missed-wins-playout` |
| a game phase | Focus extras filtered by `phase` in `buildSession` | `focus-rule.phase-filter` |

Rules apply to Mistake and Puzzle Drills only (`focus-rule.not-openings`). The rule in effect is part of the Answer.

### Answers

An Answer is a `log_entry` of kind `answer` with payload `{drillId, moves, ms, solved, grade, rule, timedOut?, wrongTry?, hints?, shown?, playout?: {moves, peakWin}}`, validated with zod where it enters the server (`answer.records`). `wrongTry`, `hints` and `shown` are optional, so every Answer already in the log still parses; the server's strict schema learns them in the same release as the client that writes them. `ms` stays the time to the first Try, so `secondsPerDrill` keeps its meaning. Writing it on the device and sending it are 004's protocol; the rows are never updated (`answer.immutable`).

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
└── puzzle-themes.ts
src/client/
├── drill-player/        # board, Focus rules, verdict, line replay
└── engine/              # Stockfish lite Web Worker wrapper
src/server/
├── drills.server.ts     # drill rows from mistakes and first puzzle Answers
├── puzzles.server.ts    # import and selection
└── reminders.server.ts
src/routes/_app/session.tsx  # path /session; reminders are a panel on /settings
public/engine/           # stockfish lite js + wasm, licence and source link
```

**Structure Decision**: extends the layout of plan 001; nothing new at the top level.

## Test strategy

Each test title starts with the spec number, the scenario ID and the requirement ID, for example `test("002 US1.3 solve.within-5-points: ...")`; scenario IDs repeat across specs, so 001's titles start `001 `. `bun run check:scenarios` (`scripts/check-scenario-tests.ts`) checks both specs; a pytest function is named `test_002_us1_3_...`.

| Scenarios | Test file | Layer |
|---|---|---|
| US1.1, US1.6, US1.7, US1.8 | `src/domain/session.test.ts` | Bun, pure |
| US1.2, US1.13 | `e2e/session.spec.ts` | Playwright, fixture Drills |
| US1.3, US1.4 | `src/domain/solve.test.ts` | Bun, fixture `move_eval` sets including the 5.0 and 5.1 point edges |
| US1.9 to US1.12 | `src/client/drill-player/drill-player.test.tsx` and `e2e/session.spec.ts` | happy-dom and Playwright, a fixture Mistake Drill and a three-move puzzle |
| US1.14, US1.15 | `src/domain/solve.test.ts` (`gradeDrill` table) and `e2e/session.spec.ts` (reload after a wrong Try) | Bun and Playwright |
| US2.1, US2.2, US2.7, US2.8 | `e2e/focus-rules.spec.ts`, and `src/client/drill-player/drill-player.test.tsx` for US2.7 and US2.8 | Playwright with `page.clock`, happy-dom |
| US2.3, US2.4 | `e2e/missed-wins.spec.ts` | Playwright, real Stockfish lite, fixture won positions |
| US2.5, US2.6 | `src/domain/session.test.ts` | Bun |
| US3.1 to US3.3 | `src/server/puzzles.server.test.ts` | Bun, 1,000-row fixture CSV |
| US4.1, US4.2 | `e2e/first-run.spec.ts` | Playwright, fake engine finishes a Game mid-Session |
| US4.3 | `src/domain/session.test.ts` | Bun |
| US5.1, US5.2, US5.4 | `src/server/reminders.server.test.ts` | Bun, fake push sender, fake clock and time zones |
| US5.3 | `e2e/reminders-ios.spec.ts` | Playwright WebKit, not standalone |

`scheduler.golden.json` guards `schedule.same-result`. Outcomes `outcome.session-15min`, `outcome.due-solved-85` and `outcome.mistakes-replace-puzzles` are product events (`session.finished`, `answer.given`) in the telemetry pipeline; `outcome.reminder-on-time` is a Prometheus histogram of send delay.

## Complexity Tracking

| Choice | Why needed | Simpler alternative rejected because |
|---|---|---|
| Session derived, never stored | One source of truth across devices (004) | A stored Session would need merging between devices |
| A Web Worker engine on the device | The Missed Wins play-out must work offline (004) | Server play-out needs a connection per move |
