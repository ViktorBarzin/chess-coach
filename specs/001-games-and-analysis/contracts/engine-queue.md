# Contract: engine queue

Shared by the TypeScript app (writer of `game` jobs, reader of results) and the Python engine worker. The canonical copy moves to `contract/README.md` in the build; both test suites read `contract/fixtures/`.

## Jobs

| `kind` | `target` | Worker writes | Done when |
|---|---|---|---|
| `game` | `game.id` | `position_eval` for every ply 0..n, `analysis` row (`nodes`, `engine_version`, `state = done`) | all rows written in one transaction with `engine_job.status = 'done'` |
| `moves` | `<game.id>:<ply>` | `move_eval` for every legal move of that position, each searched for `engine.move_nodes` | same transaction rule |
| `position` | FEN without move counters (003) | one `position_eval`-shaped row in `repertoire_eval` | same transaction rule |

## Claim

```sql
-- class = lowest priority with queued work; round-robin inside class 2
WITH next AS (
  SELECT j.id FROM engine_job j
  LEFT JOIN linked_account a ON a.player_id = j.player_id
  WHERE j.status = 'queued' AND j.priority = $class
  ORDER BY a.engine_turn_at NULLS FIRST, j.created_at   -- Player order (class 2)
  LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
UPDATE engine_job SET status = 'running', attempts = attempts + 1, heartbeat_at = now()
FROM next WHERE engine_job.id = next.id RETURNING engine_job.*;
```

Inside one Player, `moves` jobs come before `game` jobs (`queue.mistakes-before-next-game`), each ordered by `game.end_time DESC` (`backfill.newest-first`); classes 0 and 1 order by `created_at` only. The worker then sets `linked_account.engine_turn_at = now()` for that Player in the same transaction.

## Liveness

- Beat: `UPDATE engine_job SET heartbeat_at = now()` every 15 s per running job.
- Sweep, every 30 s by the worker: `running` with `heartbeat_at < now() - 2 min` goes to `queued`, or to `failed` when `attempts >= 2`, with an ERROR log line.
- After each finished job: `NOTIFY engine_done, '<engine_job.id>'`. Not durable; the `derive` sweep in the jobs pod covers lost notifications.

## Scores

`cp` and `mate` are from White's side. `mate > 0` means White mates in `mate`. Win chance is computed only in `src/domain/win-chance.ts`; the worker never applies thresholds.
