# Research: Repertoire

## R1. Opponent replies at the Player's level

- **Decision**: the lichess opening explorer's `lichess` database, blitz and rapid, at the Player's rating group and the one above; replies with at least 5% share.
- **Rationale**: Chessreps counts a reply played in 1% of games as a coverage gap and Chessbook checks against "moves opponents actually play at your rating on Lichess" (training-products.md). 1% to move 12 would grow the tree past what a 15-minute Session can train; 5% keeps the common replies. Recommended default, listed for Viktor.
- **Alternatives considered**: the masters database (wrong level); the Player's own Games only (misses common replies they have not met yet).

## R2. Explorer access

- **Decision**: one lichess OAuth token held by the server in Vault, requests one at a time, pace set from a measurement during the build, 30-day cache.
- **Rationale**: the decision says the explorer needs a token; lichess asks for one request at a time and a 1-minute wait after a 429 (game-data-sources.md). The explorer's own limit is unpublished.
- **Token owner**: a dedicated lichess account for the app, signed up with `chess-coach@viktorbarzin.me` (Viktor, 2026-12-28), so a block or a revoked token never touches his personal account. Viktor creates it, because lichess sign-up has a captcha.

## R3. Opening Drill Solve

- **Decision**: only the Repertoire move Solves an Opening Drill; another move within 5 points is shown as such but is not Solved.
- **Rationale**: the point of an Opening Drill is to recall the line; another good move leaves the line and its later moves. Recommended default, listed for Viktor.

## R4. Edits as a log over a rebuilt base

- **Decision**: `applyEdits(buildBase(...), edits)`.
- **Rationale**: ADR 0002 already logs Repertoire edits with "the later edit to a move wins"; applying them over the base makes rebuilds unable to undo them.
- **Alternatives considered**: writing edits into the stored tree (a rebuild then needs to know which nodes were edited, and devices would need tree merges).

## R5. Branch length after an explorer reply

- **Decision**: the branch ends after the Player's answer to an added reply.
- **Rationale**: the decision bounds lines by move 12 or "until the Player's games stop reaching them"; an added reply is by definition a position the Player's Games did not reach. Recommended default, listed for Viktor.
