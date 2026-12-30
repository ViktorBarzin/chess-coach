# Research: Games and analysis

Sources: `docs/research/engine-analysis.md`, `docs/research/game-data-sources.md`, `docs/research/stack-and-auth.md`, `~/code/app-stack/docs/stack.md`, `~/code/infra/stacks/reels/main.tf`, `~/code/trip-reel/docs/adr/0001-typescript-app-with-python-worker.md`.

## R1. Search budget per position

> Superseded for the new-Game budget by docs/adr/0005 (2026-12-30): 2,000,000 nodes on 4 threads, measured against a 5,000,000-node reference. The IDs below are the old `analysis.deep-new-games` and `outcome.new-game-mistake-recall`.

- **Decision**: two budgets in `app_setting`. A new Game is searched at `engine.deep_nodes`, 1,000,000 nodes per position; the Backfill and every other Game at `engine.nodes`, 200,000 (`analysis.deep-new-games`, docs/adr/0003). The Backfill redesign sets its own budget and recall target later.
- **Rationale**: `engine/bench/recall.py` on Viktor's 8 newest Games, both colours, against a 1,000,000-node reference (104 Mistakes), 2026-12-29:

  | Budget | Recall | Extra | Positions per second per core |
  |---|---|---|---|
  | 200,000 | 84.6% (88 of 104) | 10.6% (11) | 0.5 cluster, 0.28 devvm under full load |
  | 500,000 | 87.5% (91 of 104) | 8.7% (9) | 0.13 devvm under full load |
  | 700,000 | 92.3% (96 of 104) | 4.8% (5) | 0.11 devvm under full load |
  | 1,000,000 | the reference | the reference | 0.1 cluster, 0.08 devvm under full load |

  No budget below the reference met `outcome.new-game-mistake-recall` (at least 95% recall, at most 5% extra), so the new-Game budget is the reference itself. One Game of about 80 positions then takes 10 to 15 minutes on one cluster core. On a quiet devvm one 67-position Game took 485 s with `Threads=1` and 82 s with `Threads=4`.
- **Alternatives considered**: depth limits (cost varies by position, and depth 12 missed a quarter of the blunders); 1,000,000 nodes for every Game (5 times the CPU, so a 300-Game Backfill misses `outcome.backfill-2h`); 700,000 nodes for new Games (92.3% recall misses the target); `Threads=4` for a new Game (6 times faster on one Game, but results vary run to run, R2).

## R2. Engine parallelism

- **Decision**: 4 Stockfish processes with `Threads=1`, `Hash=64`, each on its own Game.
- **Rationale**: a node-limited search with one thread gives the same result every run, which makes Analyses repeatable and tests exact; throughput across Games is the goal, not speed on one Game.
- **Alternatives considered**: one process with 4 threads (results vary run to run, no faster in total).

## R3. Queue between the app and the worker

- **Decision**: a plain `engine_job` table claimed with `FOR UPDATE SKIP LOCKED`, pg-boss for jobs that run in TypeScript.
- **Rationale**: Reels runs this split today; pg-boss has no Python client.
- **Alternatives considered**: pg-boss for everything (Python would write pg-boss's internal tables); a message broker (new infra).

## R4. chess.com change detection

- **Decision**: store each month's `ETag`; never send `If-Modified-Since`; refetch closed months never once complete. During the build, after a new Game on a test account, check that the current month's `ETag` changes. If it does not, the current month is fetched without `If-None-Match` whenever the profile's `last_online` is newer than the last fetch.
- **Rationale**: `Last-Modified` equals the request time; the weak `ETag` is stable for a closed month and gave 304s; that the current month's `ETag` changes after a new Game is unverified (game-data-sources.md).

## R5. Board component

- **Decision**: `react-chessboard` (MIT) with `chess.js` (BSD-2) for rules; piece images from a set whose licence allows reuse, not chess.com's.
- **Rationale**: chess.com asks apps to respect its board, piece and glyph designs (game-data-sources.md). `chessground` is GPL-3 and would make the bundle GPL; the Stockfish WASM file in 002 is GPL too but ships as a separate file with a source link.

## R6. Contact in the chess.com User-Agent

- **Decision**: `chess-coach@viktorbarzin.me`, a forwarding alias to Viktor's mail (Viktor, 2026-12-28).
- **Rationale**: chess.com asks for contact details in the User-Agent so it can reach an app before blocking it; an alias keeps Viktor's personal address out of every request.

## R7. Game phase rule

- **Decision**: opening is moves 1 to 12; endgame starts at the first position with 6 or fewer pieces other than kings and pawns; middlegame otherwise.
- **Rationale**: a fixed, explainable rule; the move 12 line matches the Repertoire depth in 003. Lichess's divider uses a similar piece count.

## R8. Thresholds for Rushed Moves, Time Trouble and Missed Wins

- **Decision**: Rushed Moves under 5 s in blitz or 10 s in rapid with more than half the starting clock left; Time Trouble under 10% of the starting clock; winning line 80% win chance (about +3.8 pawns). All three in `app_setting`.
- **Rationale**: defaults chosen so each area catches a distinct cause. They are settings, tuned once real Players' data exists.

## R9. Weakness Area cost when areas overlap

- **Decision**: each Mistake's loss counts toward one area, first match in the order Missed Wins, Time Trouble, Rushed Moves, then its phase; each phase is its own Focus candidate.
- **Rationale**: every Mistake has a phase, so counting phases on all Mistakes would make Game Phase the Focus almost every week. The order puts the most specific cause first. Viktor approved this on 2026-12-28.

## R10. Stockfish build

- **Decision**: the official Stockfish 19 Linux release with its embedded network, the x86-64 variant matching the cluster nodes' CPU flags (`lscpu` on each node during the build; the devvm is Broadwell with AVX2), copied into the engine image with its licence and source link.
- **Rationale**: the same engine the research measured; the official binary avoids building from source.
