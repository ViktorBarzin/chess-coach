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
| `hintMove(drill, step)` | the Drill (stored best move or puzzle solution), step index | `{from, to}` of the move to find | `solve.hint` |
| `gradeDrill(attempt)` | `{wrongTry, shown, timedOut, hints, best, playout?}` | `{solved, grade}` | `solve.first-try`, `schedule.grades-tries` |
| `pickPuzzles(puzzles, candidate, rating, seen, n)` | puzzle infos | ordered IDs | `puzzle.match`, `puzzle.never-new-twice` |

Rules:

- Every input that varies by place (the current time, the time zone) is a parameter; no function reads a clock.
- Changing any output for the same input is a breaking change: bump `SCHEDULER_VERSION` and regenerate the golden file in the same commit, with the reason in the message.
