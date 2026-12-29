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

- **Decision**: about 60 notes, for the families that the Games stored in chess-coach reach most often, counted once by `scripts/rank-opening-families.ts` with `openingAt` over each Game's moves; when the stored Games name fewer than 60 families, the rest are taken in order of how many named lines each family has in the list. Variants named as their own family ("King's Gambit Accepted", "Blackmar-Diemer Gambit Declined") fold into the parent family's note. The ranking used is below.
- **Rationale**: Viktor asked for notes on about 60 main families, written once with no AI at run time. The Players' own Games are the best measure of which openings they meet; the line count of the list is a fallback that favours openings with deep theory.
- **Alternatives considered**: a note for all 149 families (many are rare first moves such as the Amar or Grob Opening, which a Repertoire rarely reaches); notes per variation (about 3,900 texts, too many to write and keep right).
- **Ranking used** (2026-12-29): the stored production Games were not read; the notes were chosen with no access to any database or live service. `scripts/rank-opening-families.ts` was also run with `--games test/fixtures/chesscom`, the local fixtures: its 466 Games reach 45 families, led by the Van't Kruijs (27 Games), Grob (24) and Kádas (24) Openings, because the fixture Games are written to exercise code paths and open with first moves spread over the whole board. That ranking measures the fixtures, not the Players, and would have given notes to families such as the Saragossa and Lemming, against the requirement's "main opening families". So the stored Games count as naming no families, and all 60 come from the fallback, `bun scripts/rank-opening-families.ts` with no `--games`, which ranks by named lines in the list, ties by name:

| # | Family | Named lines |
|---|---|---|
| 1 | Sicilian Defense | 400 |
| 2 | Ruy Lopez | 235 |
| 3 | French Defense | 212 |
| 4 | Queen's Gambit Declined | 211 |
| 5 | King's Gambit | 191 |
| 6 | Italian Game | 187 |
| 7 | English Opening | 176 |
| 8 | King's Indian Defense | 119 |
| 9 | Caro-Kann Defense | 110 |
| 10 | Nimzo-Indian Defense | 104 |
| 11 | Queen's Pawn Game | 82 |
| 12 | Queen's Indian Defense | 74 |
| 13 | Semi-Slav Defense | 73 |
| 14 | Dutch Defense | 69 |
| 15 | Benoni Defense | 66 |
| 16 | Queen's Gambit Accepted | 63 |
| 17 | Grünfeld Defense | 59 |
| 18 | Alekhine Defense | 56 |
| 19 | Vienna Game | 56 |
| 20 | Indian Defense | 53 |
| 21 | Scotch Game | 53 |
| 22 | Slav Defense | 52 |
| 23 | Petrov's Defense | 50 |
| 24 | Blackmar-Diemer Gambit | 49 |
| 25 | Four Knights Game | 49 |
| 26 | Zukertort Opening | 47 |
| 27 | Scandinavian Defense | 45 |
| 28 | Philidor Defense | 44 |
| 29 | Nimzowitsch Defense | 43 |
| 30 | Réti Opening | 43 |
| 31 | Bishop's Opening | 41 |
| 32 | Modern Defense | 40 |
| 33 | King's Pawn Game | 38 |
| 34 | Pterodactyl Defense | 33 |
| 35 | Van Geet Opening | 33 |
| 36 | Catalan Opening | 32 |
| 37 | Bird Opening | 28 |
| 38 | Pirc Defense | 28 |
| 39 | King's Indian Attack | 27 |
| 40 | Polish Opening | 27 |
| 41 | Tarrasch Defense | 27 |
| 42 | Latvian Gambit | 26 |
| 43 | Neo-Grünfeld Defense | 25 |
| 44 | Benko Gambit | 24 |
| 45 | Bogo-Indian Defense | 21 |
| 46 | Grob Opening | 20 |
| 47 | Hungarian Opening | 20 |
| 48 | Center Game | 19 |
| 49 | Nimzo-Larsen Attack | 18 |
| 50 | Englund Gambit | 16 |
| 51 | Ponziani Opening | 16 |
| 52 | Old Indian Defense | 14 |
| 53 | Rat Defense | 11 |
| 54 | Trompowsky Attack | 10 |
| 55 | Kádas Opening | 9 |
| 56 | Danish Gambit | 8 |
| 57 | London System | 8 |
| 58 | Owen Defense | 8 |
| 59 | Richter-Veresov Attack | 8 |
| 60 | English Defense | 7 |

  Folded into a note family, with their lines counted there: King's Gambit Accepted and Declined (King's Gambit), Blackmar-Diemer Gambit Accepted and Declined, Benko Gambit Accepted and Declined, Latvian Gambit Accepted, Englund Gambit Declined, Danish Gambit Accepted and Declined, Semi-Slav Defense Accepted, Center Game Accepted, Vienna Gambit, with Max Lange Defense (Vienna Game), Queen's Indian Defense, with e3 (and its Bb4+ Line), Queen's Indian Accelerated, London System, with Be2 and with Bd3, King's Indian Attack, with Bf5 and with e6, Polish Opening, with d5, and Robatsch Defense (Modern Defense). To rank by real Games later, run the script with `--games` on a folder of chess.com archive JSON and compare.
