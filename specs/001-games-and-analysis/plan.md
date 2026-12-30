# Implementation Plan: Games and analysis

**Branch**: none, `main` | **Date**: 2026-12-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/001-games-and-analysis/spec.md`

## Summary

A TanStack Start app on Bun signs Players in through Authentik with open sign-up, imports their chess.com Games one request at a time, and queues each Game for a separate Python Stockfish worker. The worker writes raw evaluations only. All chess rules that matter to a Player (win chance, Mistake, Weakness Areas, Focus) live in one pure TypeScript module, `src/domain/`, which the server runs now and the device runs in 004. This plan also lays the foundation the next three plans build on: the repo layout, the three Deployments, the engine queue and the Player log table.

## Technical Context

**Language/Version**: TypeScript 6 on Bun 1.5.0 (web app and jobs); Python 3.13 (engine worker)

**Primary Dependencies**: from `viktor/app-template`: TanStack Start, React 19, Drizzle with `bun-sql`, `@viktorbarzin/auth` (Better Auth against Authentik), `@viktorbarzin/pg`, `@viktorbarzin/realtime`, `@viktorbarzin/log`, `@viktorbarzin/telemetry`. Added: `pg-boss` (jobs), `chess.js` (rules, PGN, FEN), `react-chessboard` (board, MIT). Worker: `python-chess` (UCI driver), `psycopg` 3, Stockfish 19 official Linux binary.

**Storage**: own database `chess_coach` on the shared CloudNativePG cluster

**Testing**: `bun test` (domain and server, a fresh test database per test via `@viktorbarzin/pg`), Playwright (end to end), `pytest` (worker)

**Target Platform**: Kubernetes on the homelab infra path (ADR 0001); phones first, iOS 16.4+ and current Android Chrome

**Project Type**: web application plus a worker image, one repo

**Performance Goals**: 300-Game Backfill within 2 hours with one Player Backfilling; a new Game of an active Player Analysed within 30 minutes

**Constraints**: chess.com requests strictly one at a time; engine 4 cores; Postgres connection budget 5 per web pod

**Scale/Scope**: tens of Players at first; 300 Games of about 60 positions each per Player

## Constitution Check

`.specify/memory/constitution.md` is still the unfilled template, so there are no project gates. The plan follows the gates that apply to every app here:

- Default stack (TanStack Start, Bun, Drizzle, Authentik); Python only for engine work, as `stack.md` allows. Pass.
- Infra changes through Terraform in `infra/stacks/chess-coach`. Pass.
- Test first; every acceptance scenario gets a test that names its ID. Pass.
- Zero new spend: Stockfish, the lichess data and the cluster are free. Pass.

## Architecture

```text
 phone (PWA) ──HTTPS──► web pod: TanStack Start on Bun ───────────┐
                         pages, server functions, SSE              │
                                                                   ▼
 jobs pod (same image, bun entrypoints/jobs.js)            Postgres chess_coach
   pg-boss queues: chesscom (1 at a time), derive,   ◄──►   tables + pg-boss schema
   focus-weekly, cleanup                                    engine_job table
                                                                   ▲
 engine pod (Python image, 4 Stockfish processes) ─────────────────┘
   claims engine_job rows with FOR UPDATE SKIP LOCKED, writes evals, NOTIFY engine_done
```

Flow for one Game:

1. `chesscom` job fetches a monthly archive, upserts `game` rows, inserts one `engine_job` of kind `game`.
2. Engine claims it, evaluates every position at the budget in `app_setting`, writes `position_eval` rows and marks the job done in one transaction, then sends `NOTIFY engine_done`.
3. `derive` job (woken by `LISTEN engine_done`, with a 30-second sweep as the durable path) runs `domain/mistakes.ts` over the evals and clocks, upserts `mistake` rows, and inserts one `engine_job` of kind `moves` per Mistake position.
4. Engine evaluates every legal move of that position and writes `move_eval` rows.
5. `derive` marks the Mistake ready, publishes a realtime `invalidate` for each Player who links the Game, so open pages refresh (002 `firstrun.mistakes-join`), and in the same transaction inserts one `engine_job` of kind `combination` for the Mistake: class 1 when its `moves` job was class 1, else class 5 (`queue.combination-after-backfill`).
6. Engine walks the Combination line and writes its `combination` row with its `combination_move_eval` rows (`analysis.combination-checks`); `derive` publishes an `invalidate` again so devices mirror the checks (002 `combo.checks-pending`).

Why the worker writes only evaluations: the Mistake threshold, the Weakness Area tags and the win-chance formula run on the device too (002 Solve, 004 replay). One TypeScript copy means one place to change and one test suite. Reels shows the same split: a plain job table both languages read, because pg-boss has no Python client (trip-reel ADR 0001).

### Engine queue order (`queue.*`)

`engine_job.priority`: 0 new Game of an active Player that ended in the day before its import, 1 `moves` job of a priority-0 Game, 2 Backfill Game and the `moves` jobs of a Backfill Game, 4 Repertoire position (003), 5 `combination` job of any Mistake not from a new Game: Backfill Mistakes, Mistakes of Games analysed with the Backfill, and Mistakes stored before the checks existed (`queue.combination-after-backfill`, `queue.combination-backlog`); 3 is no longer queued. A `combination` job of a new Game's Mistake is class 1, beside its `moves` job. The claim query takes the lowest priority class with work. Inside class 2 it takes the Player whose `linked_account.engine_turn_at` is oldest, then that Player's queued `moves` jobs before their next Game, each newest Game first, and stamps `engine_turn_at = now()` in the same statement. That gives one job per Player in turn, newest first (`queue.round-robin`), and each Backfill Game's Mistakes become Drills before the Player's next Game is analysed (`queue.mistakes-before-next-game`). Backfill `moves` jobs were class 3 until migration 0009: the Backfill's 300 Games, about 20 s each, ran before any check, so a new Player waited about 2 hours for a first Drill from their own Games (`outcome.first-drills-10min`). The checks still use `engine.move_nodes`, so the Backfill's total engine time is unchanged, but Backfill done comes later: `closeBackfills` and the Backfill panel count only `game` jobs, and the last Game now waits for every check before it. At about 3 own-side Mistakes per Game and about 4 s per check (35 legal moves at 100,000 nodes), that is about 12 s per Game, so "Your Games are analysed", the past weeks of Progress and the first Repertoire build start about 36 minutes later: about 140 to 160 minutes instead of 100 to 123. This is an estimate; the load run below measures it against `outcome.backfill-3h`, which replaced `outcome.backfill-2h` and counts the checks. Backfill Combination checks are class 5, so they add nothing to it. "Time left" needs no change, because its pace comes from the gaps between finished Games, which now include the checks. Running jobs beat every 15 seconds; a job with no beat for 2 minutes goes back to queued with `attempts + 1`; at `attempts = 2` it becomes `failed` and the worker logs an ERROR line, which reaches GlitchTip (`queue.gives-up`). Results are written in one transaction with the status change, so an interrupted Game leaves nothing behind (`queue.survives-restart`), and `derive` upserts by `(game_id, ply)`, so running it twice changes nothing.

### Combination checks (`analysis.combination-checks`, `queue.combination-*`)

A `combination` job has target `<gameId>:<ply>`, the Mistake's. The worker reads the Mistake position and its `move_eval` rows, takes the best of them in the engine order of `bestMoveScore` (`src/domain/solve.ts`, mirrored in `engine/chess_coach_engine/analyse.py` and checked against one shared fixture in `contract/fixtures/`), and then, for step 2 and step 3: plays the line's Player move, searches the position for the opponent's reply at `engine.nodes`, plays it, scores every legal move of the new position at `engine.move_nodes` as a `moves` job does, and takes the best as the line's move. It stops early when a move ends the game. After the last step it searches the position after the line's last Player move at `engine.nodes` and keeps its line, at least 8 half-moves when the game allows, for the Review (002 `review.continuation`). Everything is written in one transaction with the job's status: one `combination` row `(game_id, ply, length, tail_pv, nodes)` where `length` is the Player moves the line asks for (1 to 3), and per step a `combination_step` row `(game_id, ply, step, reply, fen, line_move)` with its `combination_move_eval (game_id, ply, step, uci, cp, mate, nodes)` rows. A Mistake whose line ends after the first move gets a `combination` row with `length = 1`, so it is not queued again. At about 4 s per scored position and 0.2 s per reply search, one job takes about 8.5 s.

Order (`queue.combination-after-backfill`): `derive` queues a Mistake's `combination` job only once its `moves` job is done, because the line starts from the best move that check finds. A new Game's job is class 1 and runs right after the Game's `moves` jobs, so a new Game's Drills have their Combination within about half a minute more. Every other job is class 5, which `contract/sql/claim.sql` serves like class 2: the Player whose `engine_turn_at` is oldest, then that Player's newest Game first, stamping the turn. Class 5 sits behind class 4 on purpose: the first Repertoire build after a Backfill waits on class 4 `position` jobs (003 `outcome.ready-after-backfill`), and 2 hours of Combination checks ahead of them would delay it. One class for Backfill and backlog checks means one ordering rule; a separate class between 2 and 4 would buy nothing, because class 2 is empty once Backfills are done. The cost: while any Player Backfills, every finished Player's Combination checks wait; with today's few Players that is at most one Backfill of about 2.5 hours. At about 3 Mistakes per Game and 8.5 s per job, a 300-Game Backfill's checks take about 2.1 hours of one Stockfish process (`outcome.combinations-after-backfill`).

`queue.combination-backlog`: the `derive` sweep finds ready Mistakes with no `combination` row and no `combination` job of any status and queues them at class 5, at most 500 per sweep. The 1,149 Mistakes of the owner take about 2.7 hours of one Stockfish process, under 1 hour on the pod's 4 (`outcome.combination-backlog-done`). A failed `combination` job is not queued again, as a failed `moves` job is not.

### Engine settings (`analysis.budget-config`, `analysis.new-game-search`)

`app_setting` rows `engine.deep_nodes` (default 2000000, the new-Game budget, searched with `engine.deep_threads`, default 4), `engine.nodes` (default 200000, the fast budget) and `engine.move_nodes` (default 100000, per legal move in a Mistake position) are read at each claim. A `game` job of priority 0 is searched at `engine.deep_nodes`; every other `game` job and every `position` job at `engine.nodes`. The worker picks the budget from the claimed job's priority, the field the claim already orders by, so the new-Game rule lives in one place (`queue.new-games-first`) and a Backfill Game raised to priority 0 by an import check is searched deep too (docs/adr/0003). Each `analysis` row stores the value used. Changing them needs no release.

At 2,000,000 nodes on 4 threads one new Game of about 80 positions takes about 0.38 of the 10 to 15 minutes that 1,000,000 nodes on one thread took on the loaded cluster, so 4 to 6 minutes, against 2 to 3 minutes at 200,000 (docs/adr/0005, research.md R1).

### chess.com client (`import.*`)

- One `chesscom` pg-boss queue with `localConcurrency: 1` in the single jobs pod, so requests never overlap (`import.serial-requests`).
- User-Agent `chess-coach/<version> (+https://chess.viktorbarzin.me; chess-coach@viktorbarzin.me)`. The address is a forwarding alias to Viktor's mail (research.md R6); creating it is part of the infra checklist.
- `chesscom_archive` keeps `etag` and `complete` per username and month. A closed month fetched in full is never fetched again; the previous month is fetched once more during the first UTC day of a month; the current month always goes out with `If-None-Match` (`import.conditional-fetch`).
- On 429 or 5xx the queue pauses: the next job starts after 60 s, doubling up to 30 min, and `import_status` shows "delayed" to Players (`import.backs-off`).
- Backfill walks the archive list from the newest month back, keeping Games with `time_class` blitz or rapid, `rules` chess and the standard `initial_setup`, until it has 300 or runs out (`backfill.scope`).
- Scheduling: a pg-boss cron each minute enqueues a check for every active Player whose last check is older than 15 minutes, and for every other Player once a day; opening the app enqueues one when the last check is older than 5 minutes (`import.active-cadence`). `singletonKey = username` stops duplicate checks.

### Domain module (`src/domain/`)

Pure functions with no I/O, imported by server code now and by the device in 004:

- `win-chance.ts`: `winChance(score)`, the lichess formula, mates as ±1000 (`mistake.win-chance`).
- `mistakes.ts`: `findMistakes(game, evals, colour, thresholds)` returns Mistakes with loss, phase and tags (`mistake.*`, `weakness.game-phase`, `weakness.rushed-moves`, `weakness.time-trouble`, `weakness.missed-wins`).
- `weakness.ts`: `areaCosts(games, mistakes, thresholds)` returns the cost per candidate with the one-area-per-Mistake order; `pickFocus(costs, analysedCount)` (`weakness.cost`, `focus.*`).
- `clock.ts`: parses `[%clk]` comments and works out time spent per move with the increment.

### Player log (foundation for 002 to 004)

Every change a Player can make offline goes into one append-only `log_entry` table (ADR 0002). This plan uses kind `setting` for the Focus override, target ratings and time zone; 002 adds `answer`, 003 adds `repertoire_edit`; 004 owns the sync protocol. Current settings are the latest entry per key by `(made_at, id)`.

### Weekly Focus and Progress

A pg-boss cron each hour finds Players for whom Monday 00:00 in their time zone has passed with no `weakness_week` row for this week, computes the costs over the last 100 Analysed Games and stores one row per candidate plus the pick (`focus.weekly-pick`). When a Backfill ends, the same job fills `weakness_week` for every past week the Backfill spans, so Progress has history at once (`progress.area-history`). Ratings over time are read straight from `game` (`progress.rating-history`).

### Sign-up and access

`tanstack_app` with `signup_mode = "open"` gives Google, GitHub and email with passkey behind a Turnstile captcha, and adds every new account to `Chess Coach Users` at once (`signup.open`). The landing page is public; sign-in opens in a popup so the 004 service worker never caches Authentik pages (tasks ADR 0004). Every server function calls `requireMember` and filters by the Player's `sub` (`access.own-data`). Account deletion deletes the Player's rows by cascade and queues a `cleanup` job, which also runs daily. It deletes Games that no `player_game` row points at and whose players no Player links, and the stored months of usernames no Player links (`access.delete-account`). Games of a linked username stay even without a `player_game` row, because a stored month tag means the database holds that whole month. Switching the Linked Account deletes nothing: the old `linked_account` row turns inactive and its imports stop (`link.switch-keeps-work`).

## Project Structure

### Documentation (this feature)

```text
specs/001-games-and-analysis/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    ├── engine-queue.md
    └── chesscom-client.md
```

### Source Code (repository root)

```text
src/
├── domain/                  # pure TypeScript shared by server and device
│   ├── win-chance.ts
│   ├── mistakes.ts
│   ├── weakness.ts
│   └── clock.ts
├── server/
│   ├── db/schema.ts         # Drizzle schema, all tables
│   ├── chesscom.server.ts   # serial client, ETag, backoff
│   ├── import.server.ts     # Backfill and new Games
│   ├── derive.server.ts     # evals to Mistakes, moves jobs, realtime
│   ├── focus.server.ts      # weekly costs and Focus
│   ├── log.server.ts        # log_entry writes and current settings
│   └── *.functions.ts       # server functions for the UI
├── routes/                  # landing, link, backfill, weakness, focus, progress, settings
└── entrypoints/
    ├── migrate.ts
    └── jobs.ts              # pg-boss worker and crons
engine/                      # Python worker image
├── Dockerfile
├── pyproject.toml
├── chess_coach_engine/      # queue.py, analyse.py, main.py
└── tests/
contract/                    # engine_job semantics and JSON fixtures read by both test suites
e2e/
drizzle/
```

**Structure Decision**: one repo, two images (`ghcr.io/viktorbarzin/chess-coach` and `ghcr.io/viktorbarzin/chess-coach-engine`), three Deployments (web, jobs, engine), as Reels does. `src/domain` has no imports outside itself and `chess.js`; a Biome rule forbids `*.server.ts` and Node or Bun built-ins there.

## Infra checklist (`infra/stacks/chess-coach`, applied by CI)

1. Vault `secret/chess-coach`: `better_auth_secret`, `oidc_client_id = chess-coach`; 002 adds VAPID keys, 003 the lichess token.
2. `stacks/dbaas` `app_databases`: `chess_coach = { connection_limit = 20 }`; `stacks/vault` `pg_app_roles` with a free Tuesday slot.
3. `main.tf`: `module "app"` with `host = "chess.viktorbarzin.me"`, `signup_mode = "open"`, as `stacks/jobs`; `replicas` stays 0 until the first green build pushes an image, then 1.
4. `jobs.tf`: Deployment `chess-coach-jobs`, same image, `args = ["entrypoints/jobs.js"]` (the image entrypoint is already `bun`), 100m CPU, 256Mi.
5. `engine.tf`: Deployment `chess-coach-engine` from the engine image, `Recreate`, 1 replica, requests 4 CPU and 1Gi, limit 2Gi, password file mount as `stacks/reels` `worker`.
6. Connection budget: web 5, jobs 4, engine 5 (one per Stockfish process plus the listener), migrate 1: 15 of 20.
7. Public repo `viktor/chess-coach`; `offinfra-onboard` with `--deploy "chess-coach=migrate,chess-coach;chess-coach-jobs=jobs;chess-coach-engine=engine"`.

## Test strategy

- Each acceptance scenario has one test whose title starts with its scenario ID and the requirement ID it proves, for example `test("US4.1 mistake.threshold: 10.0 points is a Mistake, 9.9 is not")`. A script `scripts/check-scenario-tests.ts`, run in CI, fails when a scenario ID in any `spec.md` has no test title.
- External services are faked from saved responses: `test/fixtures/chesscom/` holds archive lists and monthly archives recorded once with at most 10 requests, sent one at a time. A fake chess.com server replays them, including 304 and 429.
- The engine is faked in Bun tests and e2e by `contract/fixtures/evals/*.json`; `pytest` runs the real Stockfish binary at 20,000 nodes with 1 thread, which is deterministic, on the same fixture Games, and checks its output matches the contract shape.

| Scenarios | Test file | Layer |
|---|---|---|
| US1.1 to US1.5 | `e2e/signup-and-link.spec.ts` | Playwright, `DEV_USER` for sign-in, fake chess.com |
| US2.1, US2.4, US2.5 | `src/server/import.server.test.ts` | Bun, fake chess.com |
| US2.2, US2.3 | `e2e/backfill-progress.spec.ts` | Playwright, fake engine |
| US2.6, US2.7 | `src/server/import.server.test.ts` | Bun, fake clock |
| US2.8 | `engine/tests/test_analyse.py` | pytest, real Stockfish |
| US3.1 to US3.3 | `engine/tests/test_queue.py` | pytest against a test database |
| US3.6 to US3.9 | `engine/tests/test_queue.py` | pytest against a test database, the claim order of classes 1, 2, 4 and 5 |
| US4.1 to US4.5 | `src/domain/mistakes.test.ts` | Bun, fixture evals |
| US4.6 | `src/domain/weakness.test.ts` | Bun |
| US4.7 | `engine/tests/test_analyse.py` | pytest, real Stockfish at 20,000 nodes on a fixture Mistake with a 3-move line and one that ends in mate |
| US5.1 to US5.4 | `src/server/focus.server.test.ts` | Bun, fake clock and time zones |
| US6.1 to US6.3 | `e2e/progress.spec.ts` | Playwright |
| US7.1 | `src/server/account.server.test.ts` | Bun |

Outcomes: `outcome.new-game-confirmed-recall` is measured by `engine/bench/recall.py` against a 5,000,000-node reference (docs/adr/0005); `outcome.backfill-3h`, `outcome.combinations-after-backfill`, `outcome.combination-backlog-done` and `outcome.first-game-10min` by a load run of 3 Players against the real engine before go-live; `outcome.chesscom-polite` and `outcome.new-game-30min` by Prometheus metrics `chess_coach_chesscom_requests_total{status}` and `chess_coach_analysis_lag_seconds`.

## Complexity Tracking

| Choice | Why needed | Simpler alternative rejected because |
|---|---|---|
| Second image in Python | Stockfish driving and its tests are simplest in `python-chess`, and the decision names a Python worker | A Bun worker spawning Stockfish would work, but the decision is settled |
| Own `engine_job` table beside pg-boss | Python has no pg-boss client | Python writing pg-boss's internal tables couples it to pg-boss's schema |
| Two engine passes per Game | Only Mistake positions need every legal move evaluated | Evaluating every legal move of every position costs about 30 times more |
| A third pass per Mistake for its Combination | The Combination is judged on the device with no network call; its line depends on the best move the second pass finds | Scoring every move of every position the Player might reach off the line multiplies the checks by the number of right moves at each step; the device engine judges those instead (docs/adr/0004) |
