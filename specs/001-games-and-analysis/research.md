# Research: Games and analysis

Sources: `docs/research/engine-analysis.md`, `docs/research/game-data-sources.md`, `docs/research/stack-and-auth.md`, `~/code/app-stack/docs/stack.md`, `~/code/infra/stacks/reels/main.tf`, `~/code/trip-reel/docs/adr/0001-typescript-app-with-python-worker.md`.

## R1. Search budget per position

- **Decision**: 200,000 nodes per position, stored in `app_setting`, as Viktor decided. Before go-live, `engine/bench/recall.py` analyses 20 of Viktor's Games on a cluster node at 1,000,000 and 200,000 nodes and reports Mistake recall and extras (`outcome.mistake-recall`). If recall is under 95%, raise the setting; no code changes.
- **Rationale**: the devvm measured 200k nodes at the same cost as depth 16, with 92% label agreement on one Game; there is no full-Game 1M reference yet (engine-analysis.md section 4). The same run gives the cluster's real nodes per second, which sets the Backfill estimate shown to Players.
- **Alternatives considered**: depth limits (cost varies by position, and depth 12 missed a quarter of the blunders); 1M nodes (5 times the CPU).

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

- **Decision**: open question for Viktor. chess.com asks for contact details in the User-Agent so it can reach an app before blocking it. Viktor's own address is a personal detail, which needs his consent. Recommendation: a role address on his domain, such as `chess-coach@viktorbarzin.me`, forwarding to him.

## R7. Game phase rule

- **Decision**: opening is moves 1 to 12; endgame starts at the first position with 6 or fewer pieces other than kings and pawns; middlegame otherwise.
- **Rationale**: a fixed, explainable rule; the move 12 line matches the Repertoire depth in 003. Lichess's divider uses a similar piece count.

## R8. Thresholds for Rushed Moves, Time Trouble and Missed Wins

- **Decision**: Rushed Moves under 5 s in blitz or 10 s in rapid with more than half the starting clock left; Time Trouble under 10% of the starting clock; winning line 80% win chance (about +3.8 pawns). All three in `app_setting`.
- **Rationale**: defaults chosen so each area catches a distinct cause. They are recommendations; the grilling fixed the areas, not the numbers. Listed as an open question.

## R9. Weakness Area cost when areas overlap

- **Decision**: each Mistake's loss counts toward one area, first match in the order Missed Wins, Time Trouble, Rushed Moves, then its phase; each phase is its own Focus candidate.
- **Rationale**: every Mistake has a phase, so counting phases on all Mistakes would make Game Phase the Focus almost every week. The order puts the most specific cause first. Recommended default, listed as an open question.

## R10. Stockfish build

- **Decision**: the official Stockfish 19 Linux release with its embedded network, the x86-64 variant matching the cluster nodes' CPU flags (`lscpu` on each node during the build; the devvm is Broadwell with AVX2), copied into the engine image with its licence and source link.
- **Rationale**: the same engine the research measured; the official binary avoids building from source.
