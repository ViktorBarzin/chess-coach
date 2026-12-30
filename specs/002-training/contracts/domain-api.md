# Contract: shared training functions

`src/domain/` exports these and nothing that touches I/O. The device and the server import the same build.

| Function | In | Out | Spec IDs |
|---|---|---|---|
| `winChance(score)` | `{cp} \| {mate}` from the mover's side | 0 to 100 | 001 `mistake.win-chance` |
| `replay(answers)` | Answer facts of one Drill | `{due, state}` | `schedule.fsrs`, `schedule.same-result` |
| `isDue(answers, at)` | Answer facts, instant | boolean | `session.contents` |
| `buildSession(input)` | Drills, Answers, Focus, day, limits | ordered `SessionItem[]` | `session.*`, `focus-rule.phase-filter`, `firstrun.puzzle-session` |
| `sessionInput(facts, day, opts)` | the TrainingView's Drills, Answers, Focus, limit, puzzles and rating; the day; seed and `more` | `buildSession`'s input | `session.time-budget`, `reminder.daily` |
| `localDay(now, timeZone)` | instant, time zone | `{date, start, end}` | `session.daily` |
| `judgeMistake(moveEvals, played, colour)` | stored win chances of every legal move | `{right, best}` for one Try | `solve.within-5-points` |
| `judgePuzzleStep(puzzle, step, played, position)` | puzzle, step index, move | `continue`, `found`, `wrong` for one Try | `solve.puzzle-moves` |
| `hintMove(source, step)` | `{kind: "mistake", best}`, `{kind: "puzzle", puzzle}`, `{kind: "line", uci}` or, for a Combination step, `{kind: "move", uci}` (the line move or the device engine's best); step index | `{from, to}` of the move to find | `solve.hint`, `combo.hint` |
| `gradeDrill(attempt)` | `{wrongTry, shown, timedOut, hints, best, playout?, combo?}` | `{solved, grade}`: Again on a first-move wrong Try, Show answer, clock or failed play-out; else Hard on a Hint, a right move that is not the best or `combo.slipAt`; a `wrong`, `shown` or `clock` slip also makes `solved` false | `solve.first-try`, `schedule.grades-tries`, `combo.grade` |
| `attemptFields(attempt)` | an Attempt | the Answer's `wrongTry`, `hints`, `shown`, `timedOut` and `combo`, each only when set | `answer.records`, `answer.combination` |
| `canonicalMove(fen, uci)` | position, move | the move with king-onto-rook castling as king-two-squares | `solve.within-5-points` |
| `comboAsked(view)` | a Mistake Drill | 1 when the checks are absent or `length` is 1, else `length` (at most 3) | `combo.after-first-move`, `combo.checks-pending` |
| `nextPosition(view, played, replies?)` | the Drill, the Player's moves this showing (`played[0]` the right first move), the opponent's moves after each but the last (read only off the line) | `{on: "line", step, reply, fen, lineMove, moveEvals}` while every move followed the line; `{on: "device", step, after}` once one did not, transpositions included; `"end"` after `comboAsked` moves on the line, 3 off it, with no checks, or on mate or stalemate | `combo.after-first-move`, `combo.off-line` |
| `judgeComboMove(position, played, colour)` | a line position, one Try | `judgeMistake` on the step's scores | `combo.within-5-points` |
| `storedContinuation(view, boardMoves)` | the Drill, every half-move on the board from its start | the rest of the stored line (line, then `tailPv`) when the final position is on it; with one move asked, the rest of `pv` when it is on that; else null (ask the device engine) | `review.continuation` |

Device side (`src/client/drill-player/`, not pure: each call is a JUDGE_NODES search of the device engine, ADR 0004):

| Function | In | Out | Spec IDs |
|---|---|---|---|
| `searchPosition(engine, fen)` | an off-line position, the Player to move | `{best, pv, score}`; start it while the Player thinks | `combo.off-line`, `combo.hint`, `combo.show-answer` |
| `judgeDeviceMove(engine, fen, best, played)` | the position, the search's best, one Try | `{right, best}`: right when `moveGap` is at most 5 points | `combo.within-5-points` |
| `deviceReply(engine, after)` | the position after the Player's right move | the opponent's move, or null when it has none | `combo.off-line` |
| `deviceContinuation(engine, finalFen)` | the Drill's final position | the engine's line, at most 8 half-moves | `review.continuation` |
| `useReview(line)`, `ReviewControls` | `{start, moves, drillLength, continuation}` (`continuation` an array, `"pending"` or null); keep `moves` the same array for one Drill, since a new array opens the Review again | `{at, total, fen, lastMove, animate, ...}`; chips `review-move` carry `data-index` = the `at` they go to | `review.*` |
| `pickPuzzles(puzzles, candidate, rating, seen, n)` | puzzle infos | ordered IDs | `puzzle.match`, `puzzle.never-new-twice` |

Rules:

- Every input that varies by place (the current time, the time zone) is a parameter; no function reads a clock.
- Changing any output for the same input is a breaking change: bump `SCHEDULER_VERSION` and regenerate the golden file in the same commit, with the reason in the message.
