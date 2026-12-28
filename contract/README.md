# Contract: engine queue

The canonical copy of `specs/001-games-and-analysis/contracts/engine-queue.md`. It is shared by the TypeScript app (writer of `game` jobs, reader of results) and the Python engine worker in `engine/`. Both test suites read `contract/fixtures/` and run `contract/sql/claim.sql`.

The worker writes only `engine_job`, `analysis`, `position_eval`, `move_eval` and `linked_account.engine_turn_at` (in the claim). Besides those it reads `app_setting` and `game.moves`. The schema lives in `src/server/db/schema.server.ts`.

## Jobs

| `kind` | `target` | Worker writes | Done when |
|---|---|---|---|
| `game` | `game.id` | `position_eval` for every ply 0..n, `analysis` row (`nodes`, `engine_version`, `state = done`) | all rows written in one transaction with `engine_job.status = 'done'` |
| `moves` | `<game.id>:<ply>` | `move_eval` for every legal move of that position, each searched for `engine.move_nodes`, with `nodes` the budget used | same transaction rule |
| `position` | FEN without move counters (003) | one `position_eval`-shaped row in `repertoire_eval` | same transaction rule; until 003 the worker marks such a job `failed` |

Priorities: 0 new Game of an active Player, 1 `moves` job of a priority-0 Game, 2 Backfill Game, 3 `moves` job of a Backfill Game, 4 Repertoire position (003). The budgets are the `app_setting` rows `engine.nodes` and `engine.move_nodes`, read at each claim; the `analysis` row stores the values used.

## Claim

`sql/claim.sql`, with `$1` the lowest priority class that has queued work:

- Classes 0 and 1 take the oldest job first.
- Classes 2 and 3 take the Player whose active `linked_account.engine_turn_at` is oldest, a Player never served first, then that Player's newest Game by `game.end_time DESC` (`backfill.newest-first`). The same statement sets `engine_turn_at = now()` for that Player (`queue.round-robin`). A job with a null `player_id` has no turn and comes after every Player's jobs of its class: deleting an account first passes each of its jobs to another Player who holds the Game, so only jobs nobody holds are left null.
- The claim sets `status = 'running'`, `attempts + 1` and `heartbeat_at = now()`, and for kind `game` sets `analysis.state = 'running'`.
- The worker runs the file as written, with `$1` bound by Postgres (psycopg `RawCursor`), from `CONTRACT_SQL_DIR` (default `contract/sql`; the image sets `/app/contract/sql`). `engine/tests/test_queue.py` checks the order.

Two fixes to the plan's draft: the join to `linked_account` keeps only the active row, so a Player with a set-aside account is not counted twice, and the Player's Games are ordered through `LEFT JOIN game g ON g.id = split_part(j.target, ':', 1)`, which covers `game` and `moves` targets alike.

## Liveness

- Beat: `UPDATE engine_job SET heartbeat_at = now()` every 15 s per running job.
- Sweep, every 30 s by the worker: `running` with `heartbeat_at < now() - 2 min` goes to `queued`, or to `failed` when `attempts - handbacks >= 2`, with an ERROR log line (`queue.gives-up`). For kind `game`, `analysis.state` follows: `queued` or `failed`. When a job for the same `(kind, target)` is already queued, the stale one becomes `failed` without an ERROR line and the queued one does the work.
- An error inside the analysis gives the job back at once by the same rule, so a Game whose analysis raises twice is `failed` too.
- Results, `analysis` and `status = 'done'` are written only while the job is still `running` with the claim's `attempts`; a worker whose job the sweep gave back writes nothing (`queue.survives-restart`).
- SIGTERM finishes nothing: the worker hands its running jobs back to `queued` with `handbacks + 1` (`analysis.state = 'queued'` for kind `game`), then exits, so a rollout costs no attempt. `attempts` is left as it is, so the next claim gets a new fence and the stopping worker can no longer write results. A job whose `(kind, target)` is queued already becomes `failed`, as in the sweep. If the hand-back fails, the sweep requeues the jobs after 2 minutes.
- After each finished job: `NOTIFY engine_done, '<engine_job.id>'`. Not durable; the `derive` sweep in the jobs pod covers lost notifications.

## Scores

`cp` and `mate` are from White's side. `mate > 0` means White mates in `mate`; `mate < 0` means Black does. Win chance is computed only in `src/domain/win-chance.ts`; the worker never applies thresholds.

Terminal positions: row `n` of a Game of `n` moves is the final position. When the side to move is checkmated, the row is `mate = 0`, `cp = null`, `best = null`, `pv = []`. A stalemate or another position that ends the game by rule (insufficient material, the 75-move rule, fivefold repetition) is `cp = 0`, `mate = null`, `best = null`, `pv = []`. A final position that is not over by rule (resignation, time, agreement) is searched like any other.

Search: Stockfish 19, `Threads = 1`, `Hash = 64`, a new engine game (`ucinewgame`) per Game and per `moves` job, positions in ply order with the Game's moves as history. `pv` starts with `best`; when the engine's line is shorter than 8 half-moves and the game is not over at its end, the worker searches from its end at the same budget and appends that line, until it has 8 or the game ends (`analysis.best-line`). A `moves` job searches each legal move with `searchmoves`, in UCI order, from the position's FEN.

`ply` is the 0-based index of the move about to be played: row 0 is the start position, row `k` the position after `k` moves.

## Fixtures

`fixtures/games/<id>.json`, one Game to analyse:

```json
{ "id": "<uuid>", "name": "scholars-mate", "moves": ["e2e4", "e7e5"] }
```

The Games are short and legal, with uuid5 IDs shaped like chess.com's: `opera-game` (Morphy 1858, blunders, ends in mate), `legals-mate` (a blunder, then mate), `scholars-mate` (under 5 moves, ends in mate), `missed-mate` (White misses mate in one, a Missed Wins Mistake), `loyd-stalemate` (ends in stalemate).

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

`positions` has one entry per ply 0..n with snake_case keys `ply`, `cp`, `mate`, `best`, `pv`. `moves` maps a Mistake ply to every legal move of that position, in UCI order. Its plies are every move, of either colour, that lost 10 or more points of win chance, so the fixtures serve a Player of either colour.

`engine/scripts/make_fixtures.py` writes both directories at 20,000 nodes with the real Stockfish; `engine/tests/test_analyse.py` checks that Stockfish still gives these evals exactly. After a Stockfish or analysis change, rerun the script and commit its output.
