# Contract: engine queue

The canonical copy of `specs/001-games-and-analysis/contracts/engine-queue.md`. It is shared by the TypeScript app (writer of `game` jobs, reader of results) and the Python engine worker in `engine/`. Both test suites read `contract/fixtures/` and run `contract/sql/claim.sql`.

The worker reads and writes only `engine_job`, `analysis`, `position_eval`, `move_eval` and `app_setting`. The schema lives in `src/server/db/schema.server.ts`.

## Jobs

| `kind` | `target` | Worker writes | Done when |
|---|---|---|---|
| `game` | `game.id` | `position_eval` for every ply 0..n, `analysis` row (`nodes`, `engine_version`, `state = done`) | all rows written in one transaction with `engine_job.status = 'done'` |
| `moves` | `<game.id>:<ply>` | `move_eval` for every legal move of that position, each searched for `engine.move_nodes` | same transaction rule |
| `position` | FEN without move counters (003) | one `position_eval`-shaped row in `repertoire_eval` | same transaction rule |

Priorities: 0 new Game of an active Player, 1 `moves` job of a priority-0 Game, 2 Backfill Game, 3 `moves` job of a Backfill Game, 4 Repertoire position (003). The budgets are the `app_setting` rows `engine.nodes` and `engine.move_nodes`, read at each claim; the `analysis` row stores the values used.

## Claim

`sql/claim.sql`, with `$1` the lowest priority class that has queued work:

- Classes 0 and 1 take the oldest job first.
- Classes 2 and 3 take the Player whose active `linked_account.engine_turn_at` is oldest, a Player never served first, then that Player's newest Game by `game.end_time DESC` (`backfill.newest-first`). The same statement sets `engine_turn_at = now()` for that Player (`queue.round-robin`).
- The claim sets `status = 'running'`, `attempts + 1` and `heartbeat_at = now()`, and for kind `game` sets `analysis.state = 'running'`.

Two fixes to the plan's draft: the join to `linked_account` keeps only the active row, so a Player with a set-aside account is not counted twice, and the Player's Games are ordered through `LEFT JOIN game g ON g.id = split_part(j.target, ':', 1)`, which covers `game` and `moves` targets alike.

## Liveness

- Beat: `UPDATE engine_job SET heartbeat_at = now()` every 15 s per running job.
- Sweep, every 30 s by the worker: `running` with `heartbeat_at < now() - 2 min` goes to `queued`, or to `failed` when `attempts >= 2`, with an ERROR log line (`queue.gives-up`).
- After each finished job: `NOTIFY engine_done, '<engine_job.id>'`. Not durable; the `derive` sweep in the jobs pod covers lost notifications.

## Scores

`cp` and `mate` are from White's side. `mate > 0` means White mates in `mate`; `mate < 0` means Black does. Win chance is computed only in `src/domain/win-chance.ts`; the worker never applies thresholds.

Terminal positions: row `n` of a Game of `n` moves is the final position. When the side to move is checkmated, the row is `mate = 0`, `cp = null`, `best = null`, `pv = []`. A stalemate or another drawn final position is `cp = 0`, `mate = null`, `best = null`, `pv = []`.

`ply` is the 0-based index of the move about to be played: row 0 is the start position, row `k` the position after `k` moves.

## Fixtures

`fixtures/games/<id>.json`, one Game to analyse:

```json
{ "id": "<chess.com uuid>", "moves": ["e2e4", "e7e5"] }
```

`fixtures/evals/<id>.json`, the worker's output for that Game, which the Bun tests and the fake engine replay:

```json
{
  "gameId": "<chess.com uuid>",
  "nodes": 20000,
  "engineVersion": "Stockfish 19",
  "positions": [
    { "ply": 0, "cp": 30, "mate": null, "best": "e2e4", "pv": ["e2e4", "e7e5"] }
  ],
  "moves": {
    "5": [{ "uci": "g1f3", "cp": 25, "mate": null, "nodes": 20000 }]
  }
}
```

`positions` has one entry per ply 0..n with snake_case keys `ply`, `cp`, `mate`, `best`, `pv`. `moves` maps a Mistake ply to every legal move of that position.
