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
  wrongTry?: true;              // the first Try at some step was wrong (solve.first-try)
  hints?: 1 | 2;                // the most Hint steps used at any step before the Answer was saved
  shown?: true;                 // Show answer
  playout?: { moves: string[]; peakWin: number };
  combo?: {                     // answer.combination; only when a Combination followed the first move
    asked: 2 | 3;
    slipAt: 2 | 3 | null;
    slip: "wrong" | "hint" | "shown" | "clock" | null;
    offLine: boolean;
  };
};
```

One Answer per showing of a Drill, saved when its grade is final (`answer.when-final`): `moves` holds the Player's moves up to that moment, so an Answer saved at a wrong first Try ends with that wrong move. The optional fields (`wrongTry`, `hints`, `shown`, `combo`) are optional, so Answers written before them parse unchanged; `grade` stays the only field the scheduler reads.

## Settings added (log kind `setting`)

`new_limit` (default 10), `reminder_time` (`HH:MM` or null).

## Derived, not stored

Next date and due state (`replay`), today's Session (`buildSession`), seen puzzles (Drill IDs starting `p:` with an Answer), the Player's puzzle rating (newest Game in the most-played time class).

## Lifecycle of a Drill

```text
mistake.ready ─► drill added (new) ─first Answer─► scheduled ─► ... ─► retired (Game removed or Repertoire move changed)
puzzle chosen on device ─first Answer─► drill row created on the server ─► scheduled
```

- Derive adds a Mistake's Drill in the transaction that marks it ready, for every Player whose `player_game` row is on the Mistake's colour, and again when a Player links a Game whose Mistakes were ready already. Migration `0003_backfill_mistake_drills` adds the Drills of Mistakes that were ready before 002 shipped.
- The daily `cleanup` job retires the Mistake Drills whose Game it deleted, with a new `seq`; their Answers stay.
