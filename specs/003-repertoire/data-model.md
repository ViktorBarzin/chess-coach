# Data model: Repertoire

Adds to [001](../001-games-and-analysis/data-model.md) and [002](../002-training/data-model.md).

| Table | Key | Columns | Notes |
|---|---|---|---|
| `repertoire_base` | `(player_id, colour)` | `tree` (jsonb `BaseTree`, with `explorer: "used" \| "unavailable"`), `built_at`, `inputs_hash`, `seq` | Replaced whole on each build. When `inputs_hash` is unchanged only `built_at` moves, to the build's start, so an idle rebuild changes no tree, `seq` or Drill (US4.2) and an engine evaluation that landed during the build still wakes the Player once. `seq` drives the 004 mirror. |
| `explorer_cache` | `(position_key, band)` | `body` (jsonb: totals and moves with counts), `fetched_at` | Shared by all Players. Fresh for 30 days; an older row still builds the tree until its refresh arrives. |
| `repertoire_eval` | `position_key` | `cp`, `mate`, `best`, `pv`, `nodes` | Engine evaluations of positions no Game reached; written by the engine for `engine_job` kind `position`. |
| `drill` (from 002) | `(player_id, id)` | kind `opening` rows, `area` null, `phase` `opening` | Added and retired after each build and each received edit; a Drill that comes back is un-retired with its first `added_at`. No Focus matches it. |
| `log_entry` (from 001) | `id` | kind `repertoire_edit` | Payload in plan.md. |

## Static data, shipped with the app

| File | Holds | Notes |
|---|---|---|
| `assets/chess-openings/{a..e}.tsv` | lichess openings list: `eco`, `name`, `pgn` | Vendored verbatim, CC0, source and commit in `COPYING` beside it. |
| `src/domain/openings/openings.gen.json` | `{ [positionKey]: [eco, name] }` | Made from the TSV files by `scripts/make-openings.ts`; committed; a test fails when it drifts. |
| `src/domain/openings/notes.ts` | about 60 style notes by opening family, and the family folding table | Written once; no database table. |

None of it is in Postgres or the sync log.

## Answers of Opening Drills

One Answer per Player move per line play, in 002's `AnswerPayload` with `rule: "none"`; `wrongTry`, `hints` and `shown` record a wrong first Try, the Hint steps and Show answer (`opening-drill.grades`).

## Derived, not stored

The effective tree (`applyEdits`), Opening Drill IDs, the lines for a Session (`chooseLines`), the line to a position (`pathTo`), its opening name (`openingAt`) and its main line (`mainLine`).

## Edit slot rules

| Op | Slot | Effect |
|---|---|---|
| `replace` | `(colour, key, "move")` | Player move at `key` becomes `uci` |
| `reset` | `(colour, key, "move")` or `(colour, key, uci)` | Slot follows the base again |
| `add_reply` | `(colour, key, uci)` | Opponent reply `uci` added at `key` |
| `remove_reply` | `(colour, key, uci)` | Reply and everything below it hidden |

Latest edit per slot by `(madeAt, id)` wins.
