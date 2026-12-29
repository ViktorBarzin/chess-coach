# Contract: sync API

Server routes under `/api/sync`, cookie session through `appAuth.handleApi`, CSRF-checked by the origin middleware in `src/start.ts`, zod-validated at the boundary. Types and schemas live in `src/lib/sync-types.ts`; the server side is `src/server/sync.server.ts`. Every route answers 401 `unauthorized` when the session is gone.

## `POST /api/sync/push`

Request: `{ "entries": LogEntry[] }`, at most 500 (`PUSH_MAX`).

| Status | Body | When |
|---|---|---|
| 200 | `{ "stored": string[] }` | Every ID in the request is now on the server, including ones it already had. |
| 400 | `{ "invalid": [{ "id", "reason" }] }` | One or more entries fail the schema or a domain rule (an Answer to a Drill the Player cannot have, an edit that cannot apply, an unknown setting key or value, a reminder time while the Player has no push subscription). Nothing in the batch is stored. The list names every such entry; the device marks them rejected and sends the rest again. |
| 409 | `{ "upgrade": true }` | An entry's `v` is greater than `LOG_ENTRY_VERSION`, a format newer than the server knows; an older `v` is read as that version. Nothing is stored; the device keeps the entry and asks for an app update. |
| 422 | error envelope | The body is not `{ entries: [...] }` with at most 500 items. |

Effect, in one transaction:

1. Entries whose ID the Player already holds are skipped, so a resend stores nothing and runs no side effect again (`log.merge-by-id`).
2. The rest apply in `(madeAt, id)` order through the same appenders as the server functions: `appendAnswer`, `appendRepertoireEdit`, `appendSetting`. Each inserts `ON CONFLICT (id) DO NOTHING` and runs its side effects (a Puzzle Drill row on its first Answer, Opening Drills after an edit, realtime invalidations) only for a new row. An Answer to an Opening Drill made in the same batch follows the edit that made the Drill.
3. Any refusal rolls the whole batch back. The Repertoire builds that edits ask for are queued only after the commit.

Log entries are never changed or removed (`log.append-only`), except all together when the account is deleted.

## `GET /api/sync/pull?cursor=<n>&limit=<m>[&passXmin=<x>&after=<s>]`

`limit` defaults to 500, at most 2000. Response 200:

```json
{
  "changes": [{ "table": "drill", "key": "m:abc:31", "seq": 1042, "row": { } },
              { "table": "player_game", "key": "abc", "seq": 1043, "deleted": true }],
  "entries": [LogEntry & { "seq": 1044 }],
  "cursor": 88123,
  "head": 1100,
  "more": true,
  "pass": { "xmin": 88123, "after": 1044 }
}
```

- `changes` and `entries` are in `seq` order. Tables: `drill` (with its puzzle for a Puzzle Drill), `player_game` (a Game bundle: the Game, its Analysis state, the flag and Mistakes of the Player's colour, each Mistake with the principal variation at its ply and every move's score), `repertoire_base`, `weakness_week`, `linked_account`, and the global `app_setting`. A row that left the Player comes as `deleted: true` from `sync_tombstone`.
- `entries` are the Player's log entries from every device (`log.all-devices`); the device stores them as sent.
- `head` is the highest `seq` among the Player's synced rows, entries, tombstones and `app_setting` at this snapshot. The device is up to date when it has seen a seq at or above it.
- A Game bundle counts as one row toward `limit`.

### Why the cursor is a transaction watermark

Every synced row takes its `seq` from the one sequence `change_seq` when its transaction writes it, and records that transaction in `tx` (`xid8`). A row becomes visible only when its transaction commits, so a reader can see seq 12 while seq 11 is still uncommitted. A cursor of "the highest seq sent" would skip seq 11 for good.

So `cursor` is not a seq. It is the `xmin` of a pull's snapshot (`pg_snapshot_xmin(pg_current_snapshot())`): every transaction below it had finished when that pull read. A pull sends the rows with `tx >= cursor`. A row with `tx` below the cursor was already visible to the earlier pull, or was rolled back. A row at or above it may be sent twice; the device keeps the copy with the newer seq, so a repeat is harmless.

### Paging

A pass is the run of pages that share one watermark X.

1. The first page (no `passXmin`) takes X from its own snapshot.
2. Each page runs in one REPEATABLE READ read-only transaction and selects rows with `tx >= cursor` and `seq > after` (0 when absent), in seq order, at most `limit`.
3. A full page answers `more: true`, `cursor` unchanged, and `pass: { xmin: X, after: <last seq sent> }`. The device sends `cursor`, `passXmin` and `after` back for the next page.
4. A page that is not full answers `more: false`, `cursor: X`, `pass: null`. The device stores X as its new cursor.

A row committed during the pass under a seq below `after` belongs to a transaction that was running or started after the first page's snapshot, so its `tx` is at least X and the next pass sends it.

## `POST /api/sync/puzzles`

Request: `{ "candidate": "endgame", "need": 37, "have": ["00008", "..."] }`; `need` 1 to 200, `have` at most 2000 puzzle IDs.

Response 200: `{ "puzzles": PuzzleInfo[], "exhausted": boolean }`. Up to `need` puzzles rated within `PUZZLE_RATING_BAND` of the Player's puzzle rating (002 `puzzle.player-rating`), with a theme of the candidate (`CANDIDATE_THEMES`; any theme when it names none), never a Drill of the Player and not in `have`, in 002's pool order (by puzzle ID). `exhausted` is true when fewer than `need` exist. The device tops each candidate up to 200 (`mirror.puzzle-reserve`).

## Realtime

Every `invalidate` event the server publishes also names the key `["sync"]` (`src/server/realtime.server.ts`), so any server write tells the Player's devices to pull.
