# Contract: Repertoire functions

Pure, in `src/domain/`, used by the device and the server.

| Function | In | Out | Spec IDs |
|---|---|---|---|
| `positionKey(fen)` | FEN | key string | `repertoire.transpositions` |
| `buildBase(input)` | Games, evals, explorer answers, Repertoire evals, edits, band | `{tree, needs}` | `repertoire.*` |
| `applyEdits(base, edits)` | base tree, edit log entries | effective tree | `edit.*`, 004 `edits.later-wins` |
| `openingDrills(tree)` | effective tree | `{id, positionKey, uci, reached}[]` | `opening-drill.per-move`, `opening-drill.new-limit` |
| `chooseLines(tree, dueIds)` | effective tree, due Drill IDs | lines of `{positionKey, uci, by: "player" \| "opponent"}[]` | `opening-drill.cover-due` |
| `judgeLineMove(line, step, played)` | line, step, move | `{solved, grade, expected}` | `opening-drill.solve` |

The server alone runs `buildBase`; the device runs everything else. `needs` from `buildBase` are `{kind: "explorer", key, band}` or `{kind: "eval", key}`.
