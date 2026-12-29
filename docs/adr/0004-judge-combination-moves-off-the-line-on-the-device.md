# Judge Combination moves off the engine line on the device

Status: accepted, 2026-12-29

A Combination asks the Player for up to 3 moves after a Mistake Drill's first move, and any move within 5 points of win chance of the best counts at every move (002 `combo.after-first-move`, `combo.within-5-points`). Along the engine line the server scores every legal move of the Player's 2nd and 3rd move positions ahead of time (001 `analysis.combination-checks`), so those moves are judged with no engine at hand, as first moves are. When the Player plays a different right move, the position is not one the server scored. Viktor chose to let the phone's Stockfish lite, which already ships for the Missed Wins play-out (004 `mirror.engine`), choose the opponent's reply and judge the Player's later moves from there, online and offline (002 `combo.off-line`, 004 `mirror.combination`). It searches each position at 100,000 nodes, the play-out's judge budget.

## Considered options

- Accept only the engine line's move after the first: rejected because a Player who finds an equally good move would be told it is wrong, which the 5-point rule exists to prevent.
- Score every right move's position on the server ahead of time: rejected because each step multiplies the checks by the number of right moves, often 2 to 4, against about 8.5 s of engine time per Mistake for the line alone (001 plan, "Combination checks").
- Ask the server engine at the moment of the move: rejected because it needs a connection for each move, which breaks training offline (ADR 0002, 004 `offline.full-training`), and puts engine searches on the request path.
- End the Combination when the Player leaves the line: rejected because the Player who finds another good move would lose the rest of the exercise for playing well.

## Consequences

- Stockfish lite at 100,000 nodes is weaker than the server engine, so off the line a move the server would count as right can be judged wrong, and the other way round. The spec states this in its Assumptions.
- A fixed node budget on a single-threaded engine gives the same verdict for the same position on every device; only the time to the verdict depends on the phone (`outcome.combination-verdict`).
- If the device engine cannot start or fails, the Combination ends at the Player's last right move, as the play-out falls back to the first move (`focus-rule.missed-wins-playout`).
- The engine search runs while the Player thinks, so Hint and Show answer have their move ready; the reply after the Player's move takes one more search.
