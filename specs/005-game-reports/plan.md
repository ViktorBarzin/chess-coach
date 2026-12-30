# Implementation Plan: Game Reports

**Branch**: none, `main` | **Date**: 2026-12-30 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/005-game-reports/spec.md`, and 001 `analysis.new-game-search`, `outcome.new-game-confirmed-recall`, `outcome.new-game-6min` (docs/adr/0005)

## Summary

The Player taps "Check for new Games"; a server function queues the same `chesscom` check the app already runs, and each check now leaves an `import_check` row with the new Games it found. The home page lists Games from the device replica (004), so the list, the Game Reports and "Train this Game" work offline; only the status line, its minutes-left estimates and the button ask the server. A Game Report is built on the device from the Game's bundle, which gains the moves and whether the search was deep. "Train this Game" runs the existing `DrillPlayer` over the Game's ready Mistake Drills with no Focus. When every new Game of a check is derived, the jobs pod sends one push per Player. The engine searches priority-0 Games at 2,000,000 nodes on 4 threads and reports its progress for the estimate.

## Technical Context

**Language/Version**: TypeScript 6 on Bun 1.4.3 (web, jobs, device); Python 3.13 (engine)

**Primary Dependencies**: TanStack Start 1.169 (pinned), TanStack Query, Drizzle, pg-boss, `idb`, `web-push`, python-chess with Stockfish 19

**Storage**: Postgres (tables of 001 to 004, plus `import_check`, `import_check_game`, `import_check_push` and three `analysis` columns); IndexedDB replica (004), whose Game bundle gains two fields

**Testing**: `bun test` with `TEST_DATABASE_URL`; `uv run pytest` in `engine/`; Playwright against the e2e stack (`e2e/stack.ts`, fake chess.com, fake engine); `engine/bench/recall.py` for `outcome.new-game-confirmed-recall`

**Target Platform**: installed PWA on iOS 16.4+ and Android Chrome; desktop browsers; engine pod on the homelab cluster (no CPU limit, 1 CPU request)

**Project Type**: web application with a Python worker

**Performance Goals**: status line reacts within 1 s of a tap; a found Game is in the list within 30 s; a new Game of about 80 positions is Analysed within 6 minutes with no Backfill running

**Constraints**: 002 `outcome.one-screen` at 390 by 844; additive migrations and additive server-function changes (AGENTS.md rollback rule); one chess.com request per check; at most one push per check per device

**Scale/Scope**: a handful of Players, about 300 Games each, a few new Games a day

## Constitution Check

Unfilled template; the gates of plan 001 apply. Pass. docs/adr/0005 governs the engine change.

## Design

### Import Check record (`check.*`, `status.*`, `push.once`)

`runChesscomJob` inserts an `import_check` row when a `check` job starts (username, `started_by` from the job payload, `started_at`), adds an `import_check_game` row for each Game `importNew` queues at priority 0, and sets `finished_at`, or `failed_at` with the chess.com status, before it returns. The Backfill writes no `import_check`. A `check` job payload gains `startedBy: "app" | "player"`; old payloads without it read as `"app"`.

`checkNow` (server function, `src/server/games.functions.ts`): `requireMember`, then in one transaction: refuse with `{state: "cooldown", until}` if `linked_account.check_requested_at` is within 60 s (`check.cooldown`); refuse with `{state: "backoff", until}` if `import_status.delayed_until` is in the future (`check.respects-backoff`); refuse with `{state: "running"}` if an `import_check` of this username has no `finished_at`/`failed_at` (`check.one-at-a-time`); otherwise set `check_requested_at = now()` and send the `chesscom` job with the existing `singletonKey`. The automatic paths (`scheduleChecks`, `maybeCheckOnOpen`) are unchanged apart from writing the row (`check.automatic-unchanged`).

`getCheckStatus` (server function): the latest `import_check` of the active Linked Account, the count of its Games, the count still `queued` or `running`, the cooldown and backoff ends, and an estimate for each pending Game of the Player (below). The home page polls it every 15 s while anything is pending and on the new `queryKeys.checks` invalidation, which `runChesscomJob` and `runDerive` publish to every Player linked to the username.

### Minutes left (`report.eta`, `outcome.eta-honest`)

The claim (`contract/sql/claim.sql`) sets `analysis.started_at`. The engine counts positions as it searches and the keeper, which already writes `heartbeat_at`, writes `analysis.plies_done`. Speed is positions per second over the last 10 deep Analyses that finished within 7 days (`plies / (finished_at - started_at)`), else 0.25 positions per second (2,000,000 nodes on 4 threads on the cluster, docs/adr/0005). A running Game's estimate is `(plies - plies_done) / speed`; a queued priority-0 Game adds the positions of every priority-0 Game claimed before it, divided by the engine processes free for priority 0 (1, since one 4-thread search uses the spare cores). Rounded up to whole minutes, at least 1. The estimate is online only; offline the row shows the state alone.

### Game list (`list.*`)

`src/components/games/game-list.tsx` reads the `games` store through a new replica view, `gameListOf(s, accountId, limit)` in `src/client/replica/views.ts`: Games of the active account, newest `endTime` first, 20 per page. Each row's state comes from the bundle's `analysis.state` (with `derivedAt` for Analysed), and its Mistake count from the bundle's Mistakes; the estimate comes from `getCheckStatus` when online. The panel scrolls inside its own box under the status line and the Backfill panel (`list.fits-screen`). Analysis state changes reach the device by the existing pull; the claim's state change gets a `pg_notify('engine_claimed', job_id)` that the jobs pod turns into a `sync` invalidation for the Game's Players, so Waiting turns to Analysing without the 60 s wait (`list.live`).

### Game bundle additions (`report.board`, `report.quick-note`)

`GameBundle` (`src/lib/sync-types.ts`) gains `moves: string[]` (UCI) and `analysis.quick: boolean` (true when `analysis.budget = 'fast'`). The engine writes `analysis.budget` (`'deep' | 'fast'`) with the Analysis. A migration sets `budget` for existing rows from `nodes` (1,000,000 or more is deep) and bumps `player_game.seq` for every row, so every device pulls each bundle again with the new fields (research R3). The device store needs no schema change: the bundle is stored whole.

### Game Report (`report.*`, `offline.reports`)

Route `src/routes/_app/games/$gameId.tsx`. All data from the replica:

- `gameReportOf(s, gameId)` (`views.ts`): the bundle, its Mistakes in ply order, and the Weakness summary: `areaCosts` (`src/domain/weakness.ts`) over this one Game and over the Player's last 100 Analysed Games of the active account (`FOCUS_MIN_GAMES` = 10 for the comparison), built with the same `CostInput` code that `weaknessViewOf` uses.
- `src/components/games/game-stepper.tsx`: `Board` plus Back, Forward, Start, End and a Mistake list; at a Mistake ply it draws the played and best arrows that `Board` already supports. Positions come from replaying `moves` with chess.js, which the client already ships.
- Pending: the moves show; the header shows Waiting or Analysing with the estimate; the view re-renders when the bundle changes.
- Quick note when `analysis.quick`; "No Mistakes in this Game" when there are none.

### Train this Game (`train.*`)

Route `src/routes/_app/games/$gameId.train.tsx`. It takes the Game's ready Mistake Drill ids in ply order, builds items with `mistakeDrillViewsOf(s, ids)`, and plays them one by one in `DrillPlayer` with `focus: null`, so `focusRuleFor` returns `"none"` (`train.plain`). Answers go through the same `append("answer", …)` as the Session (`train.answers-count`). The last Review's Next returns to the report. The count of Drills not yet `ready` shows on the report (`train.pending-drills`).

### Game notifications (`push.*`)

After `runDerive` finishes a Game (or `reportFailed` marks one failed), the jobs pod looks up the `import_check` rows that list it. For each check whose Games are all `done` with `derived_at` or `failed`, and for each Player with an active Linked Account on that username who has not turned the setting off, it inserts `import_check_push (check_id, player_id)` with on-conflict-do-nothing and sends only when the insert happened (`push.once`). Body: "2 Games analysed: 3 Mistakes" (the Player's Mistakes, failed Games left out); `url` is `/games/<id>` for one Game, `/` for several (`push.opens`). It sends to every `push_subscription` of the Player with `webPushSender`, dropping gone subscriptions as reminders do.

The setting is a `setting` log entry `game_notifications` (`on` | `off`), read by `currentSettings` like `reminder_time`; missing means on (`push.default-on`). Settings shows a switch in the reminders panel, enabled only when the device has a subscription. Nothing calls `Notification.requestPermission` outside the reminders flow (US5.5). The service worker's `push` handler skips `showNotification` for payloads with `kind: "games"` when a window client is visible (`push.not-when-open`).

### Engine (001 `analysis.new-game-search`)

- `app_setting` `engine.deep_nodes` becomes 2,000,000 by a migration that changes the row only if it still holds the 0008 default; a new row `engine.deep_threads` = 4.
- `queue.budgets` reads `engine.deep_threads`. `run_one` sets `Threads` to it before a priority-0 `game` job and back to 1 after it, in a `finally`.
- `analyse_game` takes an `on_position` callback; the worker keeps the count, the keeper writes `plies_done`. `complete_game` writes `budget`.
- `engine/bench/recall.py` gains `--threads` and a `--confirm-nodes` reference (default 5,000,000) that searches, with a fresh hash, both positions of every ply that either run put at a drop of 8 or more points, as in docs/adr/0005.

### Home page

`src/routes/_app/index.tsx`: the check button and status line (`src/components/games/check-status.tsx`), the Backfill panel while it runs, then the list. The two `HomeLink`s move under the list's panel or into More if the one-screen check fails at 390 by 844.

## Project Structure

### Documentation (this feature)

```text
specs/005-game-reports/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── games-functions.md
│   └── push-games.md
└── checklists/requirements.md
```

### Source Code (repository root)

```text
src/
├── server/
│   ├── games.functions.ts          # checkNow, getCheckStatus
│   ├── import-check.server.ts      # record, status, estimate
│   ├── game-push.server.ts         # push after a check's Games are derived
│   ├── import.server.ts            # writes import_check rows
│   ├── derive.server.ts            # calls game-push after each Game
│   └── db/schema.server.ts         # 3 tables, analysis columns, linked_account column
├── lib/sync-types.ts, query-keys.ts
├── client/replica/views.ts         # gameListOf, gameReportOf
├── client/sw/sw.ts                 # visible-client check for game pushes
├── components/games/               # check-status, game-list, game-stepper, weakness-summary
└── routes/_app/
    ├── index.tsx
    └── games/$gameId.tsx, games/$gameId.train.tsx
engine/
├── chess_coach_engine/analyse.py, queue.py, worker.py
└── bench/recall.py
contract/sql/claim.sql, contract/README.md
drizzle/0011_game_reports.sql
e2e/game-reports.spec.ts
```

**Structure Decision**: the existing web app with its Python worker; no new package or service.

## Testing

- Server (`bun test`): `check.*` and `status.*` against `freshDb` and the fake chess.com; `push.*` with the fake `PushSender`; the estimate with fixed `analysis` rows.
- Replica views: `gameListOf` and `gameReportOf` over `src/client/store/fixtures.ts` rows, including the Weakness summary under and over 10 Games.
- Engine (`pytest`): the Threads switch and reset, `plies_done` progress, `budget` written.
- e2e (`e2e/game-reports.spec.ts`): tap, cooldown, backoff, list states with the fake engine paused, report stepping, quick note, Train this Game under a Rushed Moves Focus, offline list and report, one push for a 3-Game check (US5; the e2e stack has no push fake today, so it gains a recording `PushSender` that the control API reads, chosen by an env variable only the stack sets), one-screen and layout checks at 390 by 844.
- Test titles start `005 USn.m <requirement ID>:`, so `bun scripts/check-scenario-tests.ts specs/005-game-reports` proves every scenario has a test; the 001 tests that named `analysis.deep-new-games` or `outcome.new-game-mistake-recall` are renamed to the new IDs.

## Complexity Tracking

None.
