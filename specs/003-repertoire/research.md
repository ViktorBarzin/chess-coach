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

## R6. Opening names and ECO codes

- **Decision**: lichess's openings list, `github.com/lichess-org/chess-openings`, files `a.tsv` to `e.tsv` copied verbatim from commit `48a8c0e` (2026-11-20) into `assets/chess-openings/`.
- **Format** (read from the repo on 2026-12-29): one TSV file per ECO volume with the header `eco	name	pgn`; 3,865 entries in 149 families, about 395 KB together. Names read `Family: Variation, Subvariation`, in title case. The `dist/` build adds `uci` and `epd` columns but is not committed, so the app replays `pgn` itself with chess.js. Each name has a unique shortest line, and the README recommends naming a game by playing back until a named position is found, which is what `openingAt` does.
- **Licence**: the README's Copyright section says the data set is in the public domain as a collection of facts, and that any copyright in its curation is released under the CC0 Public Domain Dedication. The repo has no separate LICENSE file. The app may store and serve it; `assets/chess-openings/COPYING` keeps the source, the commit and that statement.
- **Alternatives considered**: the explorer's `opening` field (needs a request per position, and the page must work offline); the `chess-openings` npm packages (third-party copies of the same data with less clear provenance).

## R7. Which families get a style note

- **Decision**: about 60 notes, for the families that the Games stored in chess-coach reach most often, counted once by `scripts/rank-opening-families.ts` with `openingAt` over each Game's moves; when the stored Games name fewer than 60 families, the rest are taken in order of how many named lines each family has in the list. Variants named as their own family ("King's Gambit Accepted", "Blackmar-Diemer Gambit Declined") fold into the parent family's note. The ranking used is pasted here when the notes are written.
- **Rationale**: Viktor asked for notes on about 60 main families, written once with no AI at run time. The Players' own Games are the best measure of which openings they meet; the line count of the list is a fallback that favours openings with deep theory.
- **Alternatives considered**: a note for all 149 families (many are rare first moves such as the Amar or Grob Opening, which a Repertoire rarely reaches); notes per variation (about 3,900 texts, too many to write and keep right).
