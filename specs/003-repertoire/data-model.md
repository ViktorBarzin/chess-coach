# Data model: Repertoire

Adds to [001](../001-games-and-analysis/data-model.md) and [002](../002-training/data-model.md).

| Table | Key | Columns | Notes |
|---|---|---|---|
| `repertoire_base` | `(player_id, colour)` | `tree` (jsonb `BaseTree`, with `explorer: "used" \| "unavailable"`), `built_at`, `inputs_hash`, `seq` | Replaced whole on each build. When `inputs_hash` is unchanged only `built_at` moves, to the build's start, so an idle rebuild changes no tree, `seq` or Drill (US4.2) and an engine evaluation that landed during the build still wakes the Player once. `seq` drives the 004 mirror. |
| `explorer_cache` | `(position_key, band)` | `body` (jsonb: totals and moves with counts), `fetched_at` | Shared by all Players. Fresh for 30 days; an older row still builds the tree until its refresh arrives. |
| `repertoire_eval` | `position_key` | `cp`, `mate`, `best`, `pv`, `nodes` | Engine evaluations of positions no Game reached; written by the engine for `engine_job` kind `position`. |
| `drill` (from 002) | `(player_id, id)` | kind `opening` rows, `area` null, `phase` `opening` | Added and retired after each build and each received edit; a Drill that comes back is un-retired with its first `added_at`. No Focus matches it. |
| `log_entry` (from 001) | `id` | kind `repertoire_edit` | Payload in plan.md. |

## Derived, not stored

The effective tree (`applyEdits`), Opening Drill IDs, the lines for a Session (`chooseLines`).

## Edit slot rules

| Op | Slot | Effect |
|---|---|---|
| `replace` | `(colour, key, "move")` | Player move at `key` becomes `uci` |
| `reset` | `(colour, key, "move")` or `(colour, key, uci)` | Slot follows the base again |
| `add_reply` | `(colour, key, uci)` | Opponent reply `uci` added at `key` |
| `remove_reply` | `(colour, key, uci)` | Reply and everything below it hidden |

Latest edit per slot by `(madeAt, id)` wins.
