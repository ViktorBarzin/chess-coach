# Data model: Games and analysis

Postgres database `chess_coach`, schema in `src/server/db/schema.ts` (Drizzle). Python reads and writes only `engine_job`, `analysis`, `position_eval`, `move_eval`, `combination`, `combination_step`, `combination_move_eval` and `app_setting`, as `contract/engine-queue.md` says.

## Tables

| Table | Key | Columns | Notes |
|---|---|---|---|
| `player` | `id` (OIDC `sub`) | `created_at`, `last_seen_at` | Created at first sign-in. Deleting a row cascades to every Player-owned table. |
| `linked_account` | `(player_id, username)` | `username` (lowercase), `active` (bool), `linked_at`, `set_aside_at`, `backfill_total` (null until known), `backfill_state` (`running`, `done`), `last_check_at`, `engine_turn_at` | At most one `active` row per Player, by a partial unique index (`link.one-account`). Switching sets the old row `active = false` and keeps it and its `player_game` rows (`link.switch-keeps-work`); linking it again sets `active = true` and imports only Games after `last_check_at` (`link.switch-back`). Not unique on `username` (`link.shared-username`). |
| `chesscom_archive` | `(username, month)` | `etag`, `complete`, `fetched_at` | `complete` is set when a closed month was fetched after it ended, with a 200 or with a 304 that proves the stored copy is final. |
| `game` | `id` (chess.com `uuid`) | `url`, `white`, `black`, `white_rating`, `black_rating`, `time_class`, `time_control`, `end_time`, `white_result`, `black_result`, `moves` (UCI `text[]`), `clocks_cs` (`int[]`, null when absent), `pgn` | One copy (`import.one-copy`). |
| `player_game` | `(player_id, game_id)` | `username`, `colour`, `source` (`backfill`, `new`) | Which Games each Player sees, and from which side. Sessions, Weakness Areas and Progress read only rows whose `username` is the Player's active account. |
| `analysis` | `game_id` | `state` (`queued`, `running`, `done`, `failed`), `nodes`, `engine_version`, `finished_at`, `derived_at` | `derived_at` null means `derive` has not run. |
| `position_eval` | `(game_id, ply)` | `cp`, `mate`, `best` (UCI), `pv` (UCI `text[]`, at least 8 half-moves) | Position before move `ply`, score from White's side. |
| `move_eval` | `(game_id, ply, uci)` | `cp`, `mate`, `nodes` | Every legal move of a Mistake position (`analysis.all-moves-in-mistakes`). |
| `combination` | `(game_id, ply)` | `length` (Player moves the line asks for, 1 to 3), `tail_pv` (UCI `text[]`, the engine's continuation after the line's last Player move), `nodes`, `engine_version` | One per Mistake once its Combination checks ran (`analysis.combination-checks`). Its absence is what `queue.combination-backlog` looks for. |
| `combination_step` | `(game_id, ply, step)` | `reply` (UCI, the opponent's move into this step), `fen`, `line_move` (UCI, the best of the step's scores, which the line follows) | `step` is 2 or 3, the Player's move number. |
| `combination_move_eval` | `(game_id, ply, step, uci)` | `cp`, `mate`, `nodes` | Every legal move of a step's position, score from White's side, as `move_eval`. |
| `mistake` | `(game_id, ply)` | `colour`, `fen`, `played`, `win_before`, `win_after`, `loss`, `phase`, `tags` (`rushed`, `time_trouble`, `missed_win`), `area` (the one it counts toward), `clock_left_cs`, `spent_cs`, `ready` | `ready` turns true when its `move_eval` rows exist. Mistake Drill IDs derive from this key (002). |
| `game_flag` | `(game_id, colour)` | `peak_win`, `missed_win` | Game-level Missed Win (`weakness.missed-wins`). |
| `engine_job` | `id` (uuid) | `kind` (`game`, `moves`, `position`, `combination`), `target`, `player_id`, `priority` (0 to 5), `status` (`queued`, `running`, `done`, `failed`), `attempts` (claims), `handbacks` (claims handed back on SIGTERM, which do not count toward giving up), `heartbeat_at`, `created_at`, `finished_at` | Unique `(kind, target)` where `status = 'queued'`. Priority 5 holds `combination` jobs of Mistakes not from a new Game, served in Player turns after classes 0 to 4 (`queue.combination-after-backfill`). |
| `weakness_week` | `(player_id, week_start, candidate)` | `cost`, `games`, `thresholds` (jsonb), `picked` | Candidates: `opening`, `middlegame`, `endgame`, `rushed`, `time_trouble`, `missed_wins`. |
| `log_entry` | `id` (uuid made on the device) | `player_id`, `seq` (bigserial, server order), `kind`, `made_at`, `device_id`, `payload` (jsonb), `received_at` | Append-only. 001 uses kind `setting` with payload `{key, value}`; keys `focus_override`, `target_rating.blitz`, `target_rating.rapid`, `time_zone`. 002 and 003 add kinds; 004 owns sync. |
| `app_setting` | `key` | `value` (jsonb) | `engine.deep_nodes`, `engine.nodes`, `engine.move_nodes`, `weakness.rushed_s`, `weakness.time_trouble_share`, `weakness.winning_line`. |

## State transitions

```text
analysis:   queued ──claim──► running ──results──► done ──derive──► (derived_at set)
                                 │ no beat 2 min
                                 ▼
                    queued, attempts+1 ──(attempts - handbacks = 2)──► failed (reported)

linked_account.backfill_state:  running ──all Backfill Games done or failed──► done
```

## Validation rules

- `game.time_class` in (`blitz`, `rapid`), standard rules and start position only (`import.skips-others`).
- `mistake` rows exist only for a colour some Player links (`mistake.only-own-moves`); `loss >= 10` (`mistake.threshold`).
- A Game, its Analysis and Mistakes are deleted only when no `player_game` row, active or set aside, points at it.
- Current settings: the latest `log_entry` of kind `setting` per key by `(made_at, id)`.
