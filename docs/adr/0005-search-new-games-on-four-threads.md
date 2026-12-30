# Search new Games at 2,000,000 nodes on 4 threads

Status: accepted, 2026-12-30. Supersedes the new-Game budget of 0003.

A new Game takes 10 to 15 minutes at 1,000,000 nodes on one thread (0003), and the Player who checks for new Games waits that long for its Game Report. Viktor chose to search a new Game at 2,000,000 nodes with `Threads=4`: on 16 of his newest blitz and rapid Games it found as many confirmed Mistakes as the 0003 search in 0.38 of the time, so about 4 to 6 minutes per Game on the cluster. The Backfill keeps 200,000 nodes on one thread.

## How it was measured

16 Games (1,285 positions), both colours, Stockfish 19 on the devvm, 2026-12-30. Each candidate searched every Game. A ply that any candidate put at a drop of 8 or more points of win chance was searched again at 5,000,000 nodes, with a fresh hash for each position; 190 of those plies are Mistakes at 5,000,000 nodes. Recall is the share of the 190 that a candidate finds; extras are its other Mistakes, as a share of 190. Time is wall time per Game against the 0003 search, with every candidate run alongside others on the same loaded machine.

| Candidate | Recall | Extras | Time |
|---|---|---|---|
| 1,000,000 nodes, 1 thread (0003) | 90.5% | 3.2% | 1.00 |
| 2,000,000 nodes, 4 threads | 91.1% | 4.2% | 0.38 |
| 1,000,000 nodes, 4 threads | 86.3% | 6.3% | 0.21 |
| 200,000 nodes, then 1,000,000 where the first pass dropped 3 or more points | 87.4% | 4.2% | 0.72 |
| 200,000 nodes, then 1,000,000 where the first pass dropped 5 or more points | 86.8% | 5.8% | 0.57 |
| 500,000 nodes, last position first | 86.3% | 6.3% | 0.51 |
| 1,000,000 nodes, last position first | 86.3% | 5.8% | 1.02 |
| 200,000 nodes, 1 thread (Backfill) | 82.1% | 9.5% | 0.23 |

Two 1,000,000-node searches that differed only in the order of the positions agreed on 160 of 178 Mistakes (90%). The 0003 target, 95% recall against a 1,000,000-node search, therefore measured that search's own variation as much as the candidate's. Recall is now measured against the 5,000,000-node search.

## Considered options

- Two passes (fast everywhere, deep where the fast pass saw a drop): rejected because 37% to 50% of positions still needed the deep search and recall fell 3 to 4 points.
- Searching from the last position back to the first, so the hash carries forward: rejected because it gave no gain at the same budget.
- 8 threads: not measured. It needs a node with 8 free cores; only node1 has them.
- An online engine (lichess cloud evaluations, free Stockfish APIs): rejected because of rate limits, opening-only coverage or shallower searches. Leela Chess Zero on the cluster's shared GPU: rejected because its scores need the Mistake rule re-tuned, and it is weaker on short tactics at low node counts.

## Consequences

- A 4-thread search gives slightly different results from run to run. The 0003 search already did so between orderings, so no test may depend on the exact Mistakes of a deep search.
- While a new Game runs, the engine pod uses up to 7 cores (4 threads and 3 Backfill processes). The pod has no CPU limit and requests 1 CPU; the node had about 5 spare cores on 2026-12-30.
- `engine/bench/recall.py` gains a threads option and the 5,000,000-node reference, so this measurement can be repeated.
