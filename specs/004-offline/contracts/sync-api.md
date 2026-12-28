# Contract: sync API

Server routes under `/api/sync`, cookie session through `appAuth.handleApi`, CSRF-checked, zod-validated at the boundary.

## `POST /api/sync/push`

Request: `{ "entries": LogEntry[] }`, at most 500.

Response 200: `{ "stored": string[] }`, every ID now on the server, including ones it already had. 400 lists entries that failed validation by ID; the device keeps them and reports the error. 409 `{ "upgrade": true }` when an entry's `v` is unknown. 401 when the session is gone.

Effect: `INSERT ... ON CONFLICT (id) DO NOTHING`, then side effects once per newly inserted entry.

## `GET /api/sync/pull?cursor=<n>&limit=<m>`

Response 200:

```json
{
  "changes": [{ "table": "drill", "key": "m:abc:31", "seq": 1042, "row": { } },
              { "table": "player_game", "key": "abc", "seq": 1043, "deleted": true }],
  "entries": [LogEntry],
  "cursor": 1043,
  "head": 1100,
  "more": true
}
```

`changes` and `entries` are in `seq` order and end at `cursor`. A Game change carries its bundle: summary, evals, Mistakes and their move evaluations.

## `POST /api/sync/puzzles`

Request: `{ "candidate": "endgame", "need": 37, "have": ["p:00008", "..."] }`. Response: `{ "puzzles": Puzzle[] }`, unseen by the Player and not in `have`.
