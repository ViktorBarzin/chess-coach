# Chess training products and what moves rating

Research for chess-coach, gathered 2026-12-28 from the products' own pages and published papers. Prices are as shown on those pages on that date. "Sourced" means a primary page or a peer-reviewed paper says it; "folk" means coaching tradition with no controlled evidence found.

## 1. Chessreps

**What it is.** An opening trainer. "A chess opening trainer built around spaced repetition" ([home](https://www.chessreps.com/)). Made by Ethan Netz, published by CHESSREPS, LLC ([about#faq](https://www.chessreps.com/about#faq)).

**What it repeats.** Opening lines from courses, not the user's games. "On Chessreps the unit is the line." Scheduling is FSRS: "FSRS spaced repetition brings each line back right before you'd forget it" ([about](https://www.chessreps.com/about)); FSRS "spaces a line's next review by how well you played it last time", and each line is replayed from move one ([vs Chessable](https://www.chessreps.com/compare/chessreps-vs-chessable)).

**Six modes** ([about](https://www.chessreps.com/about)):

| Mode | What it does (quoted) |
|---|---|
| Learn | "Play through each line move by move, with the author's notes." |
| Practice | "Replay the lines you've learned without hints." (the FSRS mode) |
| Drill | "Your learned lines in random order, with a streak that ends at your first mistake" |
| Time Trials | "Race a 60-second clock that speeds up as you score." |
| Puzzles | "Positions from Lichess games where the opponent left your line and blundered" |
| Arena | "Play your opening out as a real game against moves drawn from Lichess games near your Arena rating." Per-course rating starts at 950 and moves on "the engine's verdict at the end". |

**Course coverage method.** Courses are scored against Lichess games. "Any reply that players choose in 1% or more of games from a position counts as a gap until the course answers it." Gaps are weighted by how often the position is reached ([about#faq](https://www.chessreps.com/about#faq), [vs Chessable](https://www.chessreps.com/compare/chessreps-vs-chessable)).

**Use of the user's own games.** None found. The about page, FAQ and plans page never mention importing chess.com or Lichess games. A competitor page says the same: "ChessReps's site describes no import of your Lichess or Chess.com games" ([ChessAtlas](https://www.chessatlas.net/features/vs-chessreps), competitor-authored). Third-party summaries say Chessreps imports PGN files and Lichess studies as course material; I did not find that on chessreps.com itself.

**Program structure.** No daily plan or curriculum on the site. Structure is per course: Learn, then FSRS Practice, plus Drill streaks with leaderboards and the per-course Arena rating.

**Platforms.** Web, iPhone, iPad, Android, "your progress syncs across all of them" ([about](https://www.chessreps.com/about)). The site also publishes an OpenAPI spec, OAuth metadata and an MCP server card ([API docs](https://www.chessreps.com/docs/api)).

**Price.** Start any course free without an account; 7-day trial, then "$34.99/year" on the web; no monthly plan on [plans](https://www.chessreps.com/plans). ChessAtlas reports $4.99/month as well (competitor page, not confirmed).

## 2. Peers that turn the player's own games into training

| Product | Derived from the user's games | Core loop | Structured program | Price |
|---|---|---|---|---|
| [Aimchess](https://aimchess.com/) | Scores 6 skills vs peers at the same rating: Tactics, Endgame, Advantage capitalization, Resourcefulness, Time management, Opening performance. Mistake positions, games lost from a big advantage, wrong opening moves. Chess.com, Lichess, Chess24. | Report, then drills: Retry Mistakes, Advantage Capitalization (play out won positions vs computer), Opening Improver, 360 Trainer (mixes past mistakes), Blunder Preventer ("the opposite of a tactics puzzle", pick the safe move of two). | "Personalized Study Plan each week". Free tier: 1 daily session + 1 daily warm-up. | Free; Premium $7.99/mo or $57.99/yr (web) |
| [Noctie](https://noctie.ai/) | "Your most instructive mistakes become puzzles, and spaced repetition brings each one back until it sticks." Linked chess.com/Lichess games count too. Queues by type: opening errors, missed mates, missed tactics. | Play a humanlike bot at your level (25 levels, ~400 to 2800), per-move grade, review, drill mistakes on a spaced schedule. | Rating test for placement; IM courses (endgames, converting advantages); 15 tactical motifs, 17 mate patterns, endgames "sorted by level"; daily puzzle, weekly scenario. | EUR 96/yr or EUR 14/mo, 7-day trial |
| [Chessbook](https://www.chessbook.com/) | "Connected accounts also spot opening mistakes in your recent games"; "instant feedback when you play the wrong move". Imports past Lichess and chess.com games. | Build repertoire, check it against moves "opponents actually play at your rating on Lichess", spaced repetition of the repertoire. | Repertoire-centred; no daily curriculum described. | Free up to 200 moves; Pro about $80/yr or $8/mo |
| [ChessAtlas](https://www.chessatlas.net/features/vs-chessreps) | Syncs Lichess and chess.com games; "We flag the exact move where your game diverged from your repertoire." | Repertoire on FSRS; game import shows where prep was left; patch the hole. | Repertoire-centred. | Free (200 variations, unlimited FSRS); Premium $9.99/mo, $6.99/mo yearly, $399 once |
| Lichess [Learn from your mistakes](https://lichess.org/@/lichess/blog/learn-from-your-mistakes/WFvLpiQA) | Mistakes in one analysed game, chosen by drop in winning chances; a move that appears in the masters database is not flagged. Works on imported games. | Per game: shown the position and your move, find a better one, retry if the new move is as bad, reveal on request. Flip board to train the opponent's mistakes. | None. No persistence or scheduling across games. | Free |
| chess.com [Game Review / Retry Mistakes](https://www.chess.com/blog/News/meet-the-new-analysis-game-report-retry-mistakes-more) | Every mistake and blunder in one game, with accuracy, themes and links to related lessons. | "as many [tries] as you need to get it right", then engine guides. | Separate lessons curriculum and puzzles; puzzles are a shared pool, not built per user ([support](https://support.chess.com/en/articles/8709004-where-do-chess-com-puzzles-come-from)). | Free tier limited; Gold $49.99, Platinum $79.99, Diamond $119.99 per year (third-party figures) |
| [Chessable MoveTrainer](https://support.chess.com/en/articles/10319322-how-does-the-spaced-repetition-scheduling-work) | Nothing from the user's games found. Author-written courses. | Spaced repetition per move on a fixed 8-step ladder: 4 h, 1 d, 3 d, 1 wk, 2 wk, 1 mo, 3 mo, 6 mo; a miss resets that move to step 1. | Course-paced; optional "cycle end date" mode. | PRO $74.99/yr or $11.99/mo; courses extra (figures from Chessreps' comparison page) |
| [Listudy](https://listudy.org/) | Nothing from the user's games found. | Spaced repetition on your repertoire, blind and pieceless tactics, endgames vs Stockfish. | None. | Free, open source |

Notes:
- Aimchess claims personalized puzzles "increase your rating 31% faster than standard tactics puzzles" from a 12-week UBC randomized experiment ([aimchess.com](https://aimchess.com/)). I found no published paper; reviewers say the same ([checkmatex](https://checkmatex.app/blog/chess-com-insights-vs-aimchess-2026), [ChessPivot](https://www.chesspivot.com/en/reviews/aimchess)). Treat as a vendor claim.
- chess.com Insights is a Diamond-only stats dashboard. One third-party site says chess.com is retiring it in favour of Advanced Stats ([trueelo](https://trueelo.app/compare/chess-insights)); not confirmed on chess.com.
- Many small tools now do "puzzles from your own blunders" (Blunderbox, Chessrank, LumiChess, Chess Mirror, PatternForge with spaced repetition; see [chess.com forum request](https://www.chess.com/forum/view/site-feedback/personalized-puzzles-from-your-own-game)). The mechanic itself is common; the gap is a full program around it.
- DecodeChess: site returned HTTP 503 on 2026-12-28, so nothing verified.

## 3. What moves rating in the 1500 to 2000 band

### Sourced

1. **Game review beats playing, per hour, and is the only activity that stays ahead at higher ratings.** Southwick et al. 2026, *Psychological Science*, N = 44,213 chess.com rapid players over 6 months ([paper](https://journals.sagepub.com/doi/10.1177/09567976261452568), [PDF](https://danielsouthwick.com/wp-content/uploads/2026/08/Southwick-2026-Not-All-Practice-Is-Created-Equal.pdf)). Rating gain per hour:

   | Tier (chess.com rapid) | Games | Game review | Video lessons | Puzzles |
   |---|---|---|---|---|
   | All players | 0.86 | 4.41 | 5.21 | 0.73 |
   | Advanced, 1000+ | 0.38 | 2.25 (significant) | 3.42 (n.s.) | 0.63 (n.s.) |

   "Among advanced players, only game reviews remained significantly more efficient than gameplay." Players spent over 90% of their time on games. Limits: observational, not randomized; the tier analysis was exploratory; the advanced tier starts at 1000, so it includes but is not specific to 1550 to 1700; "puzzles" means chess.com's generic pool, not puzzles from the player's own games.
2. **Serious solitary study is the strongest predictor of skill.** Charness et al. 2005: "serious study alone was the strongest predictor of chess skill"; activities together explained about 40% of rating variance ([Wiley](https://onlinelibrary.wiley.com/doi/10.1002/acp.1106), [PDF](https://clinica.ispa.pt/sites/default/files/11_-_the_role_of_dp_in_chess_expertise.pdf)).
3. **Practice is necessary but not sufficient.** Hambrick et al. 2014 reanalysis: deliberate practice explains about 34% of variance in chess rating after correction, 66% unexplained ([PDF](https://gwern.net/doc/psychology/chess/2014-hambrick.pdf)). Sets expectations: a program cannot promise 2000.
4. **Spacing and retrieval practice work for memory.** Cepeda et al. 2006 meta-analysis, 839 assessments in 317 experiments: spaced beats massed, and the best gap grows with the retention interval ([PDF](https://www.yorku.ca/ncepeda/publications/CPVWR2006.pdf)). Testing beats re-studying at one week (Roediger and Karpicke 2006). Evidence is from verbal recall; transfer to chess positions is plausible but not tested in a chess study I found.
5. **Individual mistakes are predictable.** Maia (McIlroy-Young et al., KDD 2020) predicts human moves by rating and predicts blunders better than baselines; personalized Maia models raise move-prediction accuracy for one player by about 10 points ([KDD 2020](https://arxiv.org/abs/2006.01855), [individual models](https://www.cs.toronto.edu/~ashton/pubs/maia-individual-kdd2022.pdf)). This supports the premise that a player's mistakes are recurring and modelable.

### Folk wisdom (no controlled evidence found)

- **Woodpecker Method** (Smith and Tikkanen, Quality Chess 2018): solve one fixed puzzle set in cycles, each faster. Backed by the authors' own GM results; no controlled study.
- **Blunder check / "Real Chess"** (Dan Heisman): before every move, check whether the opponent's checks, captures and threats can be met ([definitions](https://www.danheisman.com/definitions.html)). Widely taught for club players; no trial found.
- "Tactics volume is everything below 2000", "learn endgame fundamentals", "don't memorize openings below 2000": common coaching advice; no study isolates them. Southwick's puzzle result argues against raw generic-puzzle volume as the main lever.

## 4. Mechanics worth considering

| # | Mechanic | Who does it |
|---|---|---|
| 1 | Replay your own mistake positions as puzzles on a spaced-repetition schedule | Noctie; small tools (PatternForge, Blunderbox) |
| 2 | Retry a mistake in place right after the game, retry until fixed, reveal on request | Lichess, chess.com Game Review |
| 3 | Skip "mistakes" that match master practice or humanlike reasonable moves | Lichess (masters DB check), Noctie |
| 4 | Pick mistakes by drop in win chances, not centipawns, to focus on game-deciding errors | Lichess |
| 5 | Skill profile across categories vs peers at your rating, feeding a weekly plan | Aimchess |
| 6 | Play out positions you won-then-lost against the engine (conversion training) | Aimchess Advantage Capitalization |
| 7 | Blunder-avoidance drill: choose the safe move of two | Aimchess Blunder Preventer |
| 8 | Detect where your game left your repertoire and add the fix to review | Chessbook, ChessAtlas |
| 9 | Repertoire coverage gaps from population data at your rating (1% reply threshold, weighted by frequency) | Chessreps, Chessbook |
| 10 | FSRS scheduling per line (adaptive) vs fixed interval ladder per move | Chessreps, ChessAtlas (FSRS); Chessable (fixed 8 steps) |
| 11 | Play your opening or a position out against a humanlike opponent at your rating | Chessreps Arena, Noctie |
| 12 | Streaks, leaderboards, timed modes, daily session cap | Chessreps (Drill, Time Trials), Aimchess (daily session) |
| 13 | Placement test, then level-sorted curriculum (motifs, mates, endgames) | Noctie |
| 14 | Coach view: list of a student's mistakes and blown positions | Aimchess |

## Not verified

- Chessreps PGN or Lichess study import, and a $4.99 monthly plan: only on third-party pages.
- Aimchess "31% faster" study: no publication found.
- chess.com current tier prices and Insights retirement: membership page did not render plan details; figures are third-party.
- Chessable PRO price: from Chessreps' comparison page, not Chessable.
- Lichess blog and FAQ returned HTTP 403 to the fetcher; Lichess details come from search excerpts of its own blog post.
- DecodeChess: site down (503).
