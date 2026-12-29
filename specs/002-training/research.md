# Research: Training

## R1. FSRS library

- **Decision**: `ts-fsrs`, pinned exactly; `generatorParameters({ request_retention: 0.9, enable_fuzz: false, enable_short_term: true })`; `next(card, now, grade)` folded over Answers.
- **Rationale**: fuzz is off by default in `ts-fsrs`, so the same Answers give the same card on every side (Context7, `/open-spaced-repetition/ts-fsrs`). Short-term steps (1 and 10 minutes) bring a missed Drill back inside the Session. Chessreps and ChessAtlas schedule with FSRS (training-products.md).
- **Alternatives considered**: Chessable's fixed 8-step ladder (not adaptive); SM-2 (older, worse retention fit).

## R2. Engine on the device

- **Decision**: nmrugg/stockfish.js lite single-threaded build, served from `public/engine/` and precached by 004.
- **Rationale**: about 1.7 MB, runs on iOS 16+, and needs no cross-origin isolation, so third-party images and sign-in keep working (engine-analysis.md section 1). It is weaker than the server engine; the decision accepts that for play-outs.
- **Licence**: the engine is GPL v3; the app serves it as a separate file and links its source.

## R3. Puzzle data

- **Decision**: lichess puzzle database (CC0), filtered on import to popular, often-played puzzles in the 600 to 2,800 band.
- **Rationale**: free to store and serve; filtering keeps the table to an estimated 1 to 2 million rows on the shared Postgres. The exact count is measured on the first import.
- **Note**: Southwick et al. 2026 found generic puzzles not significantly better than playing for players above 1000 (training-products.md); that fits puzzles as a top-up, not the core.

## R4. Web push

- **Decision**: `web-push` with VAPID keys from Vault, sent from the jobs pod. The build checks it runs on Bun 1.5.0 with a test send to a real Chrome subscription; if it does not, VAPID signing is written on Web Crypto (about 60 lines) instead.
- **Rationale**: the only background wake-up on iOS is Web Push, 16.4+ and installed apps only (engine-analysis.md section 1).

## R5. Defaults the grilling did not fix

New limit 10, 40 s per Drill before history, 10 s Time Trouble clock, grades Good, Hard, Again, Focus rules on every Mistake and Puzzle Drill, puzzle theme mapping. All are constants in `src/domain/` or Player settings and are listed for Viktor as recommendations.

## R6. Judging a Combination off the engine line

- **Decision**: on the engine line, judge from checks the server stores (001 `analysis.combination-checks`); off it, judge with the device engine at the play-out's judge budget of 100,000 nodes (docs/adr/0004).
- **Rationale**: the stored checks cost about 8.5 s of server engine time per Mistake (001 plan); storing checks for every right move at every step would multiply that by the number of right moves per step. The device engine already ships for Missed Wins (R2) and works offline. A fixed node budget on a single-threaded engine gives the same search for the same position, so a verdict does not depend on the phone's speed, only its time does.
- **Defaults written for the spec**: up to 3 Player moves, 10 s of Time Trouble clock per move, the play-out after the Combination; listed in spec Assumptions.

## R7. One-screen layout

- **Decision**: mock "A. Club table" (`~/.local/share/chat-images/2026-12-29/layout-mocks/A.html`, README there): prompt above the board, one action row, a fixed status line, 5 bottom tabs.
- **Rationale**: Viktor chose A over B (full-width board, two taps to every page) and C (move strip above the board, smaller squares). 390 by 844 is the iPhone viewport the mocks were drawn at. 44 points is Apple's minimum tap target in its Human Interface Guidelines.
