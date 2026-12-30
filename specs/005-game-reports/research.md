# Research: Game Reports

## R1. Where an Import Check is recorded

- **Decision**: a new `import_check` row per `check` job, written by the job itself, with `import_check_game` rows for the priority-0 Games it queued.
- **Rationale**: today only `linked_account.last_check_at` and the global `import_status` exist, so nothing knows which Games one check found (needed for `push.after-check`) or that a check failed (`status.line`). Writing the row in the job, not where the job is sent, keeps one row per check that ran: pg-boss's `stately` policy collapses repeated sends for one username, so a row written at send time could describe a check that never ran.
- **Alternatives considered**: deriving "one check's Games" from `player_game.source = 'new'` and a time window (no record of failures, and two quick checks would merge); pg-boss's own job tables (internal schema, pruned).

## R2. The minutes-left estimate

- **Decision**: positions left divided by the speed of the last 10 deep Analyses; the engine reports positions done through the keeper's heartbeat write.
- **Rationale**: the Backfill estimate (`backfill.server.ts` `secondsPerGame`) counts Games, which vary from 30 to 180 positions in Viktor's Games (16-Game bench: 37 to 184), so a per-Game pace would miss `outcome.eta-honest` on long Games. The heartbeat write already runs every few seconds, so progress costs no extra round trip.
- **Alternatives considered**: a fixed seconds-per-position constant (wrong whenever cluster load changes); a progress NOTIFY per position (more realtime traffic than the status line needs; it polls every 15 s while anything is pending).

## R3. Getting the moves to existing devices

- **Decision**: add `moves` and `analysis.quick` to `GameBundle`, and bump `player_game.seq` for every row in the migration so each device pulls every bundle again.
- **Rationale**: the device store keeps the bundle whole, so no IndexedDB schema step is needed, and the pull is cursor-based: a higher `seq` is the existing way to resend a row (the `analysis_sync_touch_game` trigger does the same). About 300 bundles of about 1 KB each per Player.
- **Alternatives considered**: fetching moves from the server when a report opens (breaks `offline.reports`); a new device store for moves (a schema step for data that belongs to the bundle).

## R4. Which Analyses are quick

- **Decision**: the engine writes `analysis.budget` (`deep` or `fast`) from the budget it picked for the job; the migration fills old rows from `nodes` (1,000,000 or more is deep).
- **Rationale**: comparing `nodes` with the current `engine.deep_nodes` setting would flip old reports whenever the setting changes.

## R5. Threads per job

- **Decision**: `run_one` sets `Threads` to `engine.deep_threads` (default 4) before a priority-0 `game` job and back to 1 in a `finally`.
- **Rationale**: python-chess sends `setoption` between searches, and Stockfish applies it before the next `go`, so one process can switch. Keeping 4 processes with one thread each for the Backfill keeps the Backfill throughput of 001 `outcome.backfill-3h`. While a new Game runs the pod uses up to 7 cores; the pod has no CPU limit and the node had about 5 spare cores on 2026-12-30 (docs/adr/0005).
- **Alternatives considered**: a dedicated new-Game process with 4 threads (idle most of the time, and a second Backfill-free code path).

## R6. Notifications

- **Decision**: reuse `push_subscription` and `webPushSender`; a `setting` log entry `game_notifications`, missing means on; once-only through an `import_check_push` row inserted before sending.
- **Rationale**: the same pattern as reminders (`reminder_sent`, `reminder_time`), so the setting syncs to every device and works offline.
- **Alternatives considered**: a column on `player` (not synced through the log, so an offline change would be lost); one push per Game (rejected by Viktor, Q9).
