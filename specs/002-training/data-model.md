# Data model: Training

Adds to the tables of [001](../001-games-and-analysis/data-model.md).

| Table | Key | Columns | Notes |
|---|---|---|---|
| `drill` | `(player_id, id)` | `kind` (`mistake`, `puzzle`, `opening`), `source` (jsonb ref), `area` (the Mistake's candidate, null otherwise), `phase` (`opening`, `middlegame`, `endgame` or null; the Mistake's phase or the puzzle's phase theme, for `focus-rule.phase-filter`), `added_at`, `retired_at`, `seq` | ID scheme in plan.md. `seq` is the server change counter that 004 syncs by. No next date column (`replay.no-stored-dates`). |
| `puzzle` | `id` (lichess `PuzzleId`) | `fen`, `moves` (UCI `text[]`, first move is the opponent's), `rating`, `themes` (`text[]`, GIN index), `popularity`, `plays` | Monthly import. |
| `push_subscription` | `endpoint` | `player_id`, `p256dh`, `auth`, `created_at` | One per device. |
| `reminder_sent` | `(player_id, day)` | `day` (the Player's local date), `sent_at` | Inserted before a reminder is sent; the key makes it once per local day. |
| `log_entry` (from 001) | `id` | kind `answer`, payload below | Append-only. |

## Answer payload

```ts
type AnswerPayload = {
  drillId: string;              // m:..., p:..., o:...
  moves: string[];              // UCI, the Player's moves only
  ms: number;                   // time to first move
  solved: boolean;
  grade: "again" | "hard" | "good";
  rule: "none" | "rushed_wait" | "clock" | "playout";
  timedOut?: true;
  playout?: { moves: string[]; peakWin: number };
};
```

## Settings added (log kind `setting`)

`new_limit` (default 10), `reminder_time` (`HH:MM` or null).

## Derived, not stored

Next date and due state (`replay`), today's Session (`buildSession`), seen puzzles (Drill IDs starting `p:` with an Answer), the Player's puzzle rating (newest Game in the most-played time class).

## Lifecycle of a Drill

```text
mistake.ready ─► drill added (new) ─first Answer─► scheduled ─► ... ─► retired (Game removed or Repertoire move changed)
puzzle chosen on device ─first Answer─► drill row created on the server ─► scheduled
```
