# Contract: Game server functions

Server functions for this app's own UI (`src/server/games.functions.ts`); both call `requireMember`.

## `checkNow()` (POST)

Returns one of:

| Result | When |
|---|---|
| `{ state: "started" }` | A `chesscom` check was sent with `startedBy: "player"`. |
| `{ state: "running" }` | A check of this username is running (`check.one-at-a-time`). |
| `{ state: "cooldown", until: ISO }` | The Player tapped less than 60 s ago (`check.cooldown`). |
| `{ state: "backoff", until: ISO }` | chess.com asked the app to wait (`check.respects-backoff`). |
| `{ state: "no-account" }` | No active Linked Account. |

Nothing is sent to chess.com from the request itself.

## `getCheckStatus()` (GET)

```ts
{
  latest: null | {
    startedBy: "app" | "player";
    startedAt: string;
    state: "running" | "finished" | "failed";
    finishedAt: string | null;
    newGames: number;   // import_check_game rows
    pending: number;    // of those, queued or running
  };
  cooldownUntil: string | null;
  backoffUntil: string | null;
  eta: Record<string /* gameId */, number /* whole minutes, >= 1 */>;
}
```

`eta` covers every Game of the Player that is queued or running at priority 0. Query key `queryKeys.checks`; invalidated by `runChesscomJob` (start, finish, fail) and `runDerive`.

Both are new functions; no existing function changes its input or return shape.
