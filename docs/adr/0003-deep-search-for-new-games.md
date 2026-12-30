# Search new Games deeper than the Backfill

Status: superseded by 0005 for the new-Game budget, 2026-12-30 (accepted 2026-12-29)

At the fast budget of 200,000 nodes per position, the engine found 84.6% (88 of 104) of the Mistakes that a 1,000,000-node search finds, with 10.6% extra, on 8 of Viktor's newest Games, both colours (`engine/bench/recall.py`, research.md R1). The target is at least 95% with at most 5% extra. Viktor chose to make the flow for one Game right first and to redesign the Backfill separately: a new Game is searched at a deeper new-Game budget that meets the target, and the Backfill keeps the fast budget for now (`analysis.deep-new-games`, `outcome.new-game-mistake-recall`).

The new-Game budget is the `app_setting` row `engine.deep_nodes`, default 1,000,000, beside `engine.nodes` (`analysis.budget-config`). The worker gives it to a `game` job of priority 0. Priority 0 is how the import already marks a new Game of an active Player (`queue.new-games-first`), and queueing a job again keeps the lower priority, so a Backfill Game that an import check later finds as new is searched deep too. The worker reads the priority from the claimed row, so the budget cannot disagree with the order the claim used.

## Considered options

- A budget column set when the job is queued: rejected because it would be a second copy of the new-Game rule, and the upgrade of a waiting Backfill Game to priority 0 would have to update it as well.
- A new-Game budget below 1,000,000: rejected because none measured met the target on the same 8 Games: 500,000 found 87.5% with 8.7% extra, 700,000 found 92.3% with 4.8% extra (research.md R1).
- Raise `engine.nodes` for every Game: rejected for now because a 300-Game Backfill would take five times as long (`outcome.backfill-2h`); the Backfill redesign decides its budget.
- `Threads` above 1 for a new Game: not taken now. Four threads searched one 67-position Game at 1,000,000 nodes in 82 s against 485 s on one thread on the devvm, but results then vary run to run (research.md R2) and the extra threads compete with the other three Stockfish processes for the pod's 4 CPUs.

## Consequences

- One new Game of about 80 positions takes one Stockfish process 10 to 15 minutes on the loaded cluster, so `outcome.new-game-30min` has less slack: up to 15 minutes before the import check finds the Game, then the deep search.
- The fast budget has no recall target until the Backfill redesign.
- Lowering `engine.deep_nodes` needs no release, but a value below 1,000,000 must first be measured with `engine/bench/recall.py --nodes <value>` on 20 Games.
