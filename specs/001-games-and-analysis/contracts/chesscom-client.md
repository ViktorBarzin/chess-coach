# Contract: chess.com client

`src/server/chesscom.server.ts`, used only from the `chesscom` pg-boss queue (one job at a time).

| Call | Request | Cache rule | Result |
|---|---|---|---|
| `checkUsername(u)` | `GET /pub/player/{u}` | none | `exists`, `not_found` |
| `archives(u)` | `GET /pub/player/{u}/games/archives` | none | list of months |
| `month(u, m)` | `GET /pub/player/{u}/games/{YYYY}/{MM}` with `If-None-Match: <etag>` when stored | skip when `complete`, except the previous month on day 1 | `unchanged` (304) or Games plus new `etag` |

- Headers: `User-Agent: chess-coach/<version> (+https://chess.viktorbarzin.me; <contact>)`, `Accept: application/json`. No HTTP/2 multiplexing.
- 429 and 5xx: the call throws `ChesscomBusy`; the queue sets the next start 60 s later, doubling to 30 min, and resets after a success.
- 404 on `checkUsername`: `not_found`, shown as "username not found" (`link.checks-username`).
- Parsing happens here, at the boundary: a Game from the JSON becomes a typed `ImportedGame` or is dropped with a reason (variant, bullet, daily, custom start). Nothing past this file sees raw chess.com JSON.
