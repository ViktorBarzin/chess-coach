# Data model: Game Reports

All changes are additive (one migration, `drizzle/0011_game_reports.sql`).

## New tables

| Table | Key | Columns | Notes |
|---|---|---|---|
| `import_check` | `id` (uuid) | `username`, `started_by` (`app` \| `player`), `started_at`, `finished_at` null, `failed_at` null, `failure` (text) null | One row per `check` job that ran. Index on (`username`, `started_at` desc). |
| `import_check_game` | (`check_id`, `game_id`) | | The priority-0 Games one check queued. Index on `game_id`. |
| `import_check_push` | (`check_id`, `player_id`) | `sent_at` | Inserted on conflict do nothing before the push is sent (`push.once`). |

## Changed tables

| Table | Column | Type | Notes |
|---|---|---|---|
| `linked_account` | `check_requested_at` | timestamptz null | Set by `checkNow`; the 1-minute cooldown (`check.cooldown`). |
| `analysis` | `started_at` | timestamptz null | Set by the claim. |
| `analysis` | `plies_done` | int, default 0 | Written by the engine keeper. |
| `analysis` | `budget` | text null (`deep` \| `fast`) | Written by `complete_game`; old rows filled from `nodes`. |
| `app_setting` | `engine.deep_nodes` | | 1,000,000 to 2,000,000 where still the 0008 default. |
| `app_setting` | `engine.deep_threads` | | New row, 4. |

The migration also bumps `player_game.seq` for every row (research R3).

## Log entries

`setting` entry `game_notifications`: `on` or `off`. Missing means on.

## Device replica

`GameBundle` gains `moves: string[]` and `analysis.quick: boolean`. No IndexedDB schema step.

## States of a Game in the list

| State | From |
|---|---|
| Waiting | `analysis.state = 'queued'` |
| Analysing | `analysis.state = 'running'`, or `done` without `derived_at` |
| Analysed | `analysis.state = 'done'` with `derived_at` |
| Failed | `analysis.state = 'failed'` |

## Import Check states

| State | Rule |
|---|---|
| running | `finished_at` and `failed_at` null |
| finished | `finished_at` set |
| failed | `failed_at` set |
