# Where engine analysis runs

Researched 2026-12-28. Question: should chess-coach run Stockfish in the phone, on the homelab cluster, or lean on the lichess cloud eval API? This file gives facts and measured numbers. It does not pick a design.

## Short answer

| Option | Cost to us | Backfill 1,000 games | Fits a new game | Main limit |
|---|---|---|---|---|
| Client (Stockfish WASM in the PWA) | 0 CPU | Not practical: hours of foreground time per user, iOS pauses JS about 3 s after backgrounding | Yes, about 25 s per game at 200k nodes (inferred) | 94 MB download for the full net; battery; iOS suspension |
| Server (Stockfish on the cluster) | 14 CPU-hours per user at 200k nodes (measured rate) | Yes, in the background | Yes, about 50 CPU-s per game | CPU-hours scale with users |
| Lichess cloud eval API | 0 CPU | No: rate limited after 6 requests in our probe | Openings only | Cached positions only, mostly early plies |

## 1. Client side: Stockfish WASM

**Builds.** [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js) is on Stockfish 19 (release v19.0.2). Its README lists:

| Build | Size (js + wasm) | Threads | Needs cross-origin isolation |
|---|---|---|---|
| Full | about 94 MB | yes | yes |
| Full, single-threaded | about 94 MB | no | no |
| Lite | about 1.6 MB | yes | yes |
| Lite, single-threaded | about 1.7 MB | no | no |
| ASM-JS | about 3 MB | no | no |

- The lite builds "use a much smaller neural network, so they are far smaller and quite a bit weaker". The README recommends lite single-threaded as the default. It says the full engine "can be very slow to load".
- Supported: "Chrome/Edge/Firefox/Opera/Safari" on "Windows 10+/macOS 11+/iOS 16+/Linux/Android".
- License: engine GPL v3, non-engine code MIT. Shipping the engine to browsers means distributing GPL code, so the source offer applies.
- [lichess-org/stockfish.wasm](https://github.com/lichess-org/stockfish.wasm) is "passively maintained", has "No NNUE support", and lists "Other browsers: No support" (Safari not named). It points to [lichess-org/stockfish-web](https://github.com/lichess-org/stockfish-web) for current ports.

**Multi-threading.** Threads need `SharedArrayBuffer`, which needs a cross-origin isolated page: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on the top document, and every cross-origin subresource must opt in with CORP or CORS ([MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/SharedArrayBuffer)). Safari and iOS Safari support it from 15.2 ([MDN compat data](https://github.com/mdn/browser-compat-data/blob/main/javascript/builtins/SharedArrayBuffer.json), `safari_ios` mirrors `safari` 15.2). COEP `require-corp` also blocks third-party images and embeds that do not send CORP, so it shapes the rest of the app.

**Phone speed.** No primary benchmark of Stockfish WASM on phones was found. Secondhand figures:
- One lichess user on Android, 8 threads: "no more than 500k" nodes/s with Stockfish 16 and its 40 MB net ([lichess forum](https://lichess.org/forum/lichess-feedback/stockfish-16-settings), quoted via search; the page returned 403 to direct fetch).
- Same thread: lichess caps hash at 32 MB on iPhone, 64 MB on iPad and Android, 512 MB on desktop.
- Desktop WASM runs at roughly 1 to 4 M nodes/s against 15 to 25 M native on an 8-core laptop ([aichess.co.uk](https://aichess.co.uk/blog/011-lichess-analysis-board-versus-a-desktop-gui-when-the-browser/), secondary).

Inferred: at 500k nodes/s a 60-ply game at 200k nodes/position takes about 24 s of foreground time, and a 1,000-game backfill about 6.7 hours.

**iOS background limits.** A Home Screen web app cannot keep running JavaScript in the background. Safari and installed PWAs get about three seconds before suspension ([Frontend Masters, Observing Mobile Background JavaScript](https://frontendmasters.com/courses/background-javascript/observing-mobile-background-javascript/)). iOS may also terminate a suspended web app to reclaim memory ([firt.dev on iOS 13](https://firt.dev/ios-13/)). Background Sync and Periodic Background Sync are absent from Safari; Web Push (iOS 16.4+) is the only background wake-up. An older WebKit bug left PWAs frozen after resume ([WebKit 211018](https://bugs.webkit.org/show_bug.cgi?id=211018)). Analysis in a worker stops when the user switches apps and must checkpoint per position.

## 2. Lichess cloud eval API

Source: the OpenAPI spec behind [lichess.org/api](https://lichess.org/api#tag/Analysis/operation/apiCloudEval), [api-cloud-eval.yaml](https://github.com/lichess-org/api/blob/master/doc/specs/tags/analysis/api-cloud-eval.yaml) (the lichess.org pages returned 403 to direct fetch).

- `GET /api/cloud-eval?fen=<X-FEN>&multiPv=<n>&variant=<key>`. No auth. CORS `*`.
- Returns `{fen, depth, knodes, pvs: [{cp | mate, moves}]}`, scores from White's view, up to 5 lines.
- "Get the cached evaluation of a position, if available. Opening positions have more chances of being available. There are about 320 million positions in the database." A miss is a 404.
- "Use this endpoint to fetch a few positions here and there. If you want to download a lot of positions, get the full list from our exported database."
- Rate limits: "Only make one request at a time." On 429, "waiting one minute before retrying will be sufficient, but some limits may require longer." Requests without a proper `User-Agent` "may be rejected or rate limited".
- Bulk alternative: [database.lichess.org evals](https://database.lichess.org/#evals), 418,731,891 positions, updated 2026-12-24, CC0 ("Use them for research, commercial purpose, publication, anything you like"). The evals come from lichess users' browsers.

**Measured probe** (one of Viktor's blitz games, one request at a time, 1.5 s apart):

| Ply | Result | Depth | knodes |
|---|---|---|---|
| 2 | 200 | 50 | 2,675,985 |
| 4 | 200 | 34 | 75,212 |
| 6 | 200 | 32 | 47,558 |
| 8 | 200 | 24 | 9,134 |
| 10 | 200 | 22 | 1,418 |
| 12 | 200 | 21 | 2,072 |
| 16 | 429 | | |

Coverage held to ply 12 here, but depth fell fast, and the 7th request in about 10 s hit the rate limit. Per-game analysis through this API is not workable; the CC0 export is the usable form, as an opening cache.

## 3. Server side: measured on this devvm

**Setup.** Intel Xeon E5-2699 v4 @ 2.20 GHz (Broadwell, 2016), `nproc` 32, 1 thread per core. Load average 12 to 26 during the runs (shared box). Stockfish 16 from apt was no longer installed, so the run used the official Stockfish 19 `x86-64-universal` release binary (NNUE net `nn-1a298aa575a0`, 109 MiB). Threads 1, Hash 64 MB, `nice -n 19`, `ucinewgame` per game. Games: Viktor's chess.com archive for 2026-11 (59 games, 58 blitz), the 3 median-length games (59, 59, 60 plies; 60 or 61 positions each). CPU-seconds read from the engine process's `/proc/<pid>/stat`.

**Measured** (one run per game; ranges are across the 3 games):

| Limit | Games | Positions/game | Avg nodes/position | CPU-s per game | Nodes/s |
|---|---|---|---|---|---|
| Depth 12 | 3 | 60 to 61 | 13,700 to 19,900 | 7.9 to 8.7 (mean 8.2) | 92k to 136k |
| Depth 16 | 3 | 60 to 61 | 129,000 to 188,000 | 38.8 to 56.7 (mean 49.5) | 195k to 210k |
| 200k nodes | 1 | 60 | 200,126 | 50.7 | 236k |
| 1M nodes | 1 (first 10 positions) | 10 of 60 | 1,000,438 | 41.4 for 10, so 248 per game (extrapolated) | 242k |

How to read it:
- The limiter is one CPU core: CPU time matched wall time within 1% on the node-limited runs. Depth 12 shows lower nodes/s because each short search pays fixed per-search overhead.
- Node-limited cost is near constant per position, so the 1M figure extrapolates linearly. Depth-limited cost varies by position (39 to 57 s at depth 16).
- 236k nodes/s per core is slow. Stockfish's [benchmark guidance](https://github.com/official-stockfish/Stockfish/wiki/Advanced-topics) expects at least 1 M nodes/s per core on modern cloud CPUs (quoted via search). This old, loaded CPU at nice 19 sets a pessimistic bound; cluster nodes may be 2 to 4 times faster (unmeasured).

**Backfill cost** at this box's per-core speed, 60 positions per game (Viktor's median):

| Limit | 1 user, 1,000 games | 100 users, 100,000 games |
|---|---|---|
| Depth 12 | 2.3 CPU-h | 228 CPU-h |
| 100k nodes (lichess's auto pass) | about 7 CPU-h (inferred, half of 200k) | about 700 CPU-h (inferred) |
| Depth 16 | 13.8 CPU-h | 1,375 CPU-h |
| 200k nodes | 14.1 CPU-h | 1,409 CPU-h |
| 1M nodes | 69 CPU-h | 6,890 CPU-h |

Example: with 16 spare cores on the cluster (assumption), 100 users at 200k nodes take about 88 hours, about 3.7 days. Steady state is small: Viktor played 59 games in 2026-11, which is 50 CPU-minutes a month at 200k nodes; 100 such users need about 83 CPU-h a month, about 0.12 of one core.

## 4. How much search classifies blunders reliably

**Lichess thresholds** (from source, not docs):
- Win% = 50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1), cp clamped to ±1000 ([scalachess eval.scala](https://github.com/lichess-org/scalachess/blob/master/core/src/main/scala/eval.scala), constant from [lila PR 11148](https://github.com/lichess-org/lila/pull/11148)).
- A move is a blunder, mistake or inaccuracy when the mover's winning chances (range -1 to 1) drop by 0.3, 0.2 or 0.1 ([lila Advice.scala](https://github.com/lichess-org/lila/blob/master/modules/tree/src/main/Advice.scala)). On the 0 to 100 Win% scale that is 15, 10 and 5 points. Mate transitions have separate rules in the same file.
- Move accuracy% = 103.1668100711649 * exp(-0.04354415386753951 * winDiff) - 3.166924740191411. Game accuracy is the mean of a volatility-weighted mean and a harmonic mean of move accuracies, window size plies/10 clamped to 2..8 ([lila AccuracyPercent.scala](https://github.com/lichess-org/lila/blob/master/modules/analyse/src/main/AccuracyPercent.scala); explainer at [lichess.org/page/accuracy](https://lichess.org/page/accuracy)).
- Lichess's own server budget per move ([lila Work.scala](https://github.com/lichess-org/lila/blob/master/modules/fishnet/src/main/Work.scala)): 1,000,000 nodes for a requested game analysis, 300,000 for the cheat hunter, 100,000 for the automatic tutor pass, 5,000,000 for official broadcasts.

**Chess.com thresholds** ([How are moves classified?](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-and-etc)): expected points lost 0.00 Best, up to 0.02 Excellent, 0.02 to 0.05 Good, 0.05 to 0.10 Inaccuracy, 0.10 to 0.20 Mistake, 0.20 to 1.00 Blunder. Expected points depend on rating and eval, and the curve is not published, so a lichess-style formula cannot reproduce chess.com labels exactly.

**Measured label agreement** (lichess cuts applied to the evals above, both sides' moves):

| Comparison | Moves | Same label | Blunders found by both | Missed by the lighter search | Extra in the lighter search |
|---|---|---|---|---|---|
| Depth 12 vs depth 16 | 177 (3 games) | 142 (80%) | 18 | 6 of 24 (25%) | 1 |
| Depth 12 vs 200k nodes | 59 (1 game) | 46 (78%) | 1 | 1 of 2 | 0 |
| Depth 16 vs 200k nodes | 59 (1 game) | 54 (92%) | 2 | 0 of 2 | 0 |

Reading: depth 12, the budget of the earlier scan of Viktor's games, missed a quarter of the blunders depth 16 saw, in one game by a wide margin (15 vs 38 Win% points). Depth 16 and 200k nodes cost the same here and agree closely. There is no full-game 1M-node reference yet, so "reliable" at 200k is not proven; the 1-game comparison is too small to rank 200k against 1M. A node limit gives a fixed cost per position, which is what lichess uses.

What would settle it: run 1M nodes over about 20 games on a cluster node as the reference, then measure blunder recall for 100k, 200k and depth 12 against it. The same run gives the cluster's real nodes/s.

## Appendix: method and files

- Scripts (not kept, outside the repo): `/tmp/engine-bench/bench.py` (timing and labels), `/tmp/engine-bench/compare.py` (relabel and agreement), `/tmp/engine-bench/cloudprobe.py` (cloud eval probe). Raw results: `/tmp/engine-bench/result-*.json`.
- chess.com requests: 2 (archive list, 2026-11 month), User-Agent `chess-coach-research/0.1`. Lichess cloud eval requests: 7, stopped at the first 429.
- The first labelling pass used 30/20/10 Win% points by mistake; all labels above were recomputed from saved evals with lichess's 15/10/5.
- Caveats: one run per game; shared box under load; blitz games only; 3 games is a small sample for blunder recall.
