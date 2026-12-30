# Feature Specification: Games and analysis

**Feature Branch**: none, specs live on `main`

**Created**: 2026-12-28

**Status**: Approved (grilling session, 2026-12-28); Combination checks added by Viktor's feedback, 2026-12-29; the new-Game search on 4 threads and the Player-started Import Check added by the Game Reports grilling, 2026-12-30

**Input**: User description: "Anyone signs up, links one chess.com account, and chess-coach imports and analyses their Games: a Backfill of the most recent 300 blitz and rapid Games, then every new Game. The Analysis finds Mistakes, measures four Weakness Areas, picks a weekly Focus and shows Progress."

## Scope and boundaries

This spec covers the data side of chess-coach: who can use it, where Games come from, how they are analysed, what counts as a Mistake, how Weakness Areas and the Focus are measured, and the Progress page.

- **002-training** turns Mistakes into Mistake Drills, adds Puzzle Drills, builds the daily Session, applies the Focus play rules and sends reminders. This spec only promises the data those features read: Mistakes with their positions, the win chance of every legal move in each Mistake position, the engine's checks of each Mistake's Combination, the Weakness Areas of each Mistake, and the current Focus.
- **003-repertoire** builds the Repertoire from the Games and Analysis this spec stores.
- **004-offline** mirrors this spec's data to the device. Importing and analysing Games always need the server, so nothing in this spec works offline except reading data already on the device.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign up and link a chess.com account (Priority: P1)

A chess player who has never used chess-coach opens chess.viktorbarzin.me on their phone, signs up with Google, GitHub or an email and passkey, and types their chess.com username. chess-coach confirms the username exists and starts the Backfill at once.

**Why this priority**: Nothing else works without a Player and a Linked Account.

**Independent Test**: Sign up as a new person, link a known chess.com username, and see the Backfill start with a Game count.

**Acceptance Scenarios**:

1. **US1.1** **Given** a visitor with no account, **When** they open the app, **Then** they see what chess-coach does and a sign-up and sign-in choice of Google, GitHub or email with passkey.
2. **US1.2** **Given** a new visitor completes sign-up and the captcha, **When** sign-up finishes, **Then** they are a Player at once, with no approval step, and are asked for their chess.com username.
3. **US1.3** **Given** a Player enters a chess.com username that exists, **When** they confirm it, **Then** it becomes their Linked Account and the Backfill starts.
4. **US1.4** **Given** a Player enters a username chess.com does not know, **When** they confirm it, **Then** they see that the username was not found and nothing is linked.
5. **US1.5** **Given** another Player already linked the same username, **When** this Player links it too, **Then** linking succeeds and each Player has their own training data.

---

### User Story 2 - Backfill and ongoing import (Priority: P1)

After linking, chess-coach imports the Player's most recent 300 blitz and rapid Games and analyses them newest first. The Player sees how far it has got. From then on, each new blitz or rapid Game is imported and analysed without the Player doing anything.

**Why this priority**: Mistakes come only from Analysed Games; the newest Games matter most for training.

**Independent Test**: Link an account with known Games; check that 300 Games are imported, that the newest is analysed first, and that a Game played afterwards is imported and analysed.

**Acceptance Scenarios**:

1. **US2.1** **Given** a Player with more than 300 blitz and rapid Games, **When** the Backfill runs, **Then** exactly the 300 most recent of them are imported, and bullet, daily and variant Games are skipped.
2. **US2.2** **Given** a Backfill in progress, **When** the Player looks at the app, **Then** they see how many Games are imported and how many are Analysed out of the total, and an estimate of the time left.
3. **US2.3** **Given** a Backfill in progress, **When** Games finish Analysis, **Then** they finish in order from newest to oldest.
4. **US2.4** **Given** a Player with fewer than 300 blitz and rapid Games, **When** the Backfill runs, **Then** all of them are imported and the Backfill total equals that number.
5. **US2.5** **Given** a Player with no blitz or rapid Games, **When** the Backfill runs, **Then** it ends at once and the Player is told that Mistake Drills will appear after their first blitz or rapid Game.
6. **US2.6** **Given** an active Player whose Backfill is done, **When** they finish a new blitz or rapid Game on chess.com, **Then** the Game is imported and Analysed within 30 minutes with no action from them.
7. **US2.7** **Given** a Player opens the app, **When** their last import check is older than 5 minutes, **Then** a check for new Games starts.
8. **US2.8** **Given** a new Game of an active Player and a Backfill Game both waiting, **When** each is Analysed, **Then** the new Game is searched at the new-Game budget and the Backfill Game at the fast budget, and each Analysis records the budget it used.

---

### User Story 3 - Fair analysis for many Players (Priority: P1)

Several Players link accounts on the same day. A Player who is training sees their newest Game analysed quickly, and every Backfilling Player sees steady progress, whatever the size of the others' Backfills.

**Why this priority**: The engine is the most expensive shared resource; without fair order one Backfill starves everyone.

**Independent Test**: Queue three Backfills and one new Game of an active Player; check the order in which Games are analysed.

**Acceptance Scenarios**:

1. **US3.1** **Given** Backfills are running, **When** an active Player's new Game arrives, **Then** it is analysed before any further Backfill Game.
2. **US3.2** **Given** three Players are Backfilling, **When** the engine takes the next Games, **Then** it takes one Game from each Player in turn, newest first within each Player.
3. **US3.3** **Given** the analysis service stops in the middle of a Game, **When** it starts again, **Then** that Game is analysed again from its start and no Game is skipped or counted twice.
4. **US3.4** **Given** two Players are Backfilling and the Mistake checks of one Player's analysed Game are queued, **When** the engine takes that Player's next turn, **Then** it checks that Game's Mistakes before it analyses the Player's next Game, the other Player keeps their turn in between, and a new Game of an active Player still goes first.
6. **US3.6** **Given** Mistakes stored before Combination checks existed, **When** the checks for them are queued, **Then** they run only when no other engine job is queued, newest Game first.
7. **US3.7** **Given** a Backfilling Player whose analysed Game has a Mistake whose first-move check is done, **When** the engine takes that Player's next turn, **Then** it analyses the Player's next Game, and the Mistake's Combination checks wait until no Game, first-move check or Repertoire position is queued.
8. **US3.8** **Given** a new Game of an active Player with a Mistake, **When** the Mistake's first-move check is done, **Then** its Combination checks run next, before any Backfill Game.
9. **US3.9** **Given** two Players whose Backfills are done with Combination checks queued, **When** the engine takes the checks, **Then** it takes one from each Player in turn, newest Game first within each Player.

---

### User Story 4 - Mistakes and Weakness Areas (Priority: P1)

Each Analysed Game yields the Player's Mistakes. Each Mistake is tagged with its game phase and, where they apply, Rushed Moves, Time Trouble and Missed Wins. The Player sees, for each Weakness Area, how much win chance it costs them per Game.

**Why this priority**: Mistakes are the raw material for training and Weakness Areas decide the Focus.

**Independent Test**: Analyse a fixed set of Games with known evaluations and clock times; check the Mistakes found and the cost of each area.

**Acceptance Scenarios**:

1. **US4.1** **Given** an Analysed Game, **When** one of the Player's moves loses 10 or more points of win chance, **Then** it is a Mistake; a move that loses 9.9 points is not.
2. **US4.2** **Given** a Mistake, **When** it is stored, **Then** it has its position, the move played, the engine's best move and continuation, the win chance of every legal move in that position, the clock time left and the time spent on the move.
7. **US4.7** **Given** a Mistake whose first-move check is done, **When** its Combination checks finish, **Then** the Player's line move, the opponent's reply and the win chance of every legal move are stored for the Player's 2nd and 3rd move positions along the engine line, and fewer when the line ends sooner.
3. **US4.3** **Given** a Mistake played in under the Rushed Moves time while more than half of the starting clock was left, **When** it is tagged, **Then** it is a Rushed Moves Mistake.
4. **US4.4** **Given** a Mistake played with less than the Time Trouble share of the starting clock left, **When** it is tagged, **Then** it is a Time Trouble Mistake.
5. **US4.5** **Given** a Game in which the Player reached a winning position and then drew or lost, **When** it is analysed, **Then** it counts as a Missed Win; a Mistake whose best move led to a winning position also counts as a Missed Win.
6. **US4.6** **Given** the Player's last 100 Analysed Games, **When** the Player opens the Weakness Areas view, **Then** they see the cost of each area in points of win chance per Game.

---

### User Story 5 - Weekly Focus (Priority: P2)

Each week chess-coach picks the Weakness Area that costs the Player the most and makes it the Focus. The Player sees why, and can pick another area instead.

**Why this priority**: The Focus shapes training in 002, but training works without it.

**Independent Test**: Give a Player known area costs, pass the weekly boundary, and check the picked Focus; then override it.

**Acceptance Scenarios**:

1. **US5.1** **Given** a Player with at least 10 Analysed Games, **When** the week starts at Monday 00:00 in their time zone, **Then** the Focus becomes the area with the highest cost over their last 100 Analysed Games.
2. **US5.2** **Given** a Focus was picked, **When** the Player opens it, **Then** they see each area's cost and that the Focus is the highest.
3. **US5.3** **Given** a Player overrides the Focus, **When** the next week starts, **Then** their choice stays until they switch back to automatic.
4. **US5.4** **Given** a Player with fewer than 10 Analysed Games, **When** the week starts, **Then** no Focus is picked and the Player is told how many more Games are needed.

---

### User Story 6 - Progress (Priority: P2)

The Player sees their chess.com rating over time, each Weakness Area's cost over time, and an optional target rating they set themselves.

**Why this priority**: It shows whether training works, but it is not needed to train.

**Independent Test**: With Analysed Games over several weeks, open Progress and check the rating line, the area lines and the target line.

**Acceptance Scenarios**:

1. **US6.1** **Given** imported Games, **When** the Player opens Progress, **Then** they see their blitz and rapid ratings after each Game over time.
2. **US6.2** **Given** several weeks of Analysed Games, **When** the Player opens Progress, **Then** they see each Weakness Area's cost per week.
3. **US6.3** **Given** the Player sets a target rating for blitz, **When** they open Progress, **Then** the target shows on the blitz rating chart with the distance to it; clearing it removes it.

---

### User Story 7 - Leave chess-coach (Priority: P3)

A Player can delete their account and everything chess-coach holds about them.

**Why this priority**: Required for a public app, rarely used.

**Independent Test**: Delete a Player and check that none of their data remains.

**Acceptance Scenarios**:

1. **US7.1** **Given** a Player confirms account deletion, **When** it completes, **Then** their Linked Account, Answers, Drills, Repertoire, settings and Progress are gone, and Games no other Player links are gone too.

### Edge Cases

- chess.com answers "too many requests" or is down: imports wait and retry later, still one request at a time, and the Player sees "chess.com is not answering, retrying".
- A Game has no clock times: it is analysed and its Mistakes count for Game Phase and Missed Wins, but not for Rushed Moves or Time Trouble.
- A Game started from a custom position or with non-standard rules: skipped.
- A Game ends at month change: monthly archives file Games by end time, so the previous month is checked again during the first day of the new month.
- The same Game is in two Players' accounts (they played each other): it is imported and analysed once and serves both.
- A Game has fewer than 5 moves: imported, analysed, and it counts in the 100-Game window like any other.
- A Player changes their Linked Account, or switches back to one they linked before: see `link.switch-keeps-work` and `link.switch-back`.
- A Player's mate threats and mates: win chance uses the mate rules of the lichess measure, so a missed mate is a Mistake when it loses 10 or more points.
- The engine fails on one Game twice: that Game is marked failed, skipped, and reported; the queue moves on.

## Requirements *(mandatory)*

### Functional Requirements

**Sign-up and access**

- **signup.open**: Anyone MUST be able to become a Player at chess.viktorbarzin.me by signing up with Google, GitHub, or an email with a passkey, after passing a captcha, with no approval step.
- **signup.landing**: A visitor who is not signed in MUST see what chess-coach does and a way to sign up or sign in.
- **access.own-data**: A Player MUST see and change only their own Linked Account, Mistakes, Weakness Areas, Focus, settings and Progress. Games are public chess.com data but are shown only to Players who link one of their two usernames.
- **access.delete-account**: A Player MUST be able to delete their account; deletion removes everything listed in US7.1 within 24 hours.

**Linked Account**

- **link.one-account**: A Player MUST have at most one Linked Account, a chess.com username, and MUST NOT be asked to prove they own it.
- **link.checks-username**: Linking MUST check that the username exists on chess.com and refuse it with a clear message when it does not.
- **link.shared-username**: Two or more Players MAY link the same username; each keeps separate training data.
- **link.switch-keeps-work**: A Player MUST be able to replace their Linked Account. The old account's Games, Analysis and Mistakes, and the Player's Drills and Answers for it, MUST be kept but set aside: they leave Sessions, Weakness Areas and Progress, and its imports stop. A Backfill starts for the new account, reusing any Game already Analysed for any Player. Settings and Repertoire edits for moves still reached are kept.
- **link.switch-back**: When a Player links an account they linked before, its set-aside Games, Drills and Answers MUST come back as they were, and only Games played since it was set aside are imported and analysed; no Game is analysed twice.

**Import**

- **backfill.scope**: The Backfill MUST import the most recent 300 finished blitz and rapid Games of the Linked Account, rated or unrated, standard rules from the standard start position, or all of them when there are fewer.
- **backfill.newest-first**: Backfill Games MUST be analysed newest first.
- **backfill.progress-visible**: While the Backfill runs, the Player MUST see the number of Games imported and Analysed out of the Backfill total and an estimate of the time left.
- **import.new-games**: After the Backfill, every new blitz or rapid Game of the Linked Account MUST be imported and analysed.
- **import.active-cadence**: For an active Player, one who opened the app in the last 7 days, the app MUST check for new Games at least every 15 minutes and when the Player opens the app if the last check is older than 5 minutes; for other Players at least once a day. The Player can also start one at any time (005 `check.button`).
- **import.serial-requests**: All requests to chess.com, across all Players, MUST be made one at a time.
- **import.conditional-fetch**: Each monthly archive MUST be fetched with the tag from its last fetch, so an unchanged month costs no download; a month that ended before the current month MUST NOT be fetched again once it was fetched complete, except the previous month during the first day of a new month.
- **import.identifies-app**: Requests to chess.com MUST name the app, its URL and a contact address.
- **import.backs-off**: On a refusal or an error from chess.com, imports MUST pause and retry later with growing waits, and the Player MUST see that imports are delayed.
- **import.one-copy**: A Game MUST be stored once, keyed by its chess.com ID, and serve every Player who links either of its usernames.
- **import.skips-others**: Bullet, daily and variant Games and Games from a custom start position MUST NOT be imported.

**Analysis**

- **analysis.every-position**: Every position of every imported Game MUST be evaluated by the engine with a fixed search budget per position.
- **analysis.budget-config**: Each search budget MUST be a setting, changeable without a release; each Analysis records the budget it used.
- **analysis.new-game-search**: A new Game, one analysed first under `queue.new-games-first`, MUST be searched at the new-Game budget, default 2,000,000 nodes per position, with 4 search threads (docs/adr/0005). Every other Game, Backfill Games included, MUST be searched at the fast budget, default 200,000 nodes per position, on one thread. A Backfill Game that an import check finds as a new Game while it still waits is a new Game.
- **analysis.best-line**: For every position the Analysis MUST keep the engine's best move and its continuation, at least 8 half-moves when the game allows.
- **analysis.all-moves-in-mistakes**: For every Mistake position the Analysis MUST also keep the win chance after each legal move, so a Drill answer can be judged with no engine at hand.
- **analysis.combination-checks**: For every Mistake position the Analysis MUST also check the Combination that starts there: from the best move of `analysis.all-moves-in-mistakes`, it plays the engine's reply, keeps the win chance after each legal move in the Player's 2nd move position and takes the best of them as the line's move, then does the same for the 3rd move position. It MUST stop early when the game is over, and MUST keep the engine's continuation after the line's last move for the Review in 002.
- **queue.new-games-first**: New Games of active Players MUST be analysed before any Backfill Game, oldest arrival first. A Game that ended more than a day before it was imported, such as one played while its account was set aside, is analysed with the Backfill Games.
- **queue.round-robin**: Backfill Games MUST be analysed one Game at a time from each Backfilling Player in turn, newest first within each Player.
- **queue.mistakes-before-next-game**: A Backfilling Player's queued Mistake checks, the search of every legal move in a Mistake position (`analysis.all-moves-in-mistakes`), MUST run before that Player's next Backfill Game. A Game's checks are queued only once its Analysis is derived, which happens after the Game finishes; the engine can take the Player's next Game in that gap, so a Game's checks may run one Game late, about 20 s. Each check takes one of that Player's turns under `queue.round-robin`, so the Mistakes of each Backfill Game become Drills while the Backfill continues, newest Game first.
- **queue.combination-after-backfill**: A Mistake's Combination checks MUST be queued as soon as its first-move check is done. For a Mistake of a new Game under `queue.new-games-first` they MUST run right after that Game's first-move checks. For every other Mistake, Backfill Mistakes included, they MUST run only when no Game, first-move check or Repertoire position is queued, one Player at a time in turn and newest Game first within each Player, so a Backfill and its first-move checks (`queue.mistakes-before-next-game`) never wait for them. Until they finish, the Mistake's Drill asks only for its first move (002 `combo.checks-pending`).
- **queue.combination-backlog**: Mistakes that have no Combination checks and no queued ones, such as those stored before the checks existed, MUST get them queued, in the order `queue.combination-after-backfill` gives Backfill Mistakes. A check that failed is not queued again.
- **queue.survives-restart**: A Game whose Analysis was interrupted MUST be analysed again in full; no Game may be lost or produce Mistakes twice.
- **queue.gives-up**: A Game whose Analysis fails twice MUST be marked failed and skipped, and the failure MUST be reported to the operator.

**Mistakes**

- **mistake.win-chance**: Win chance MUST be computed with the lichess formula: Win% = 50 + 50 × (2 / (1 + exp(-0.00368208 × cp)) − 1), with cp clamped to ±1000 and mates scored as the maximum for the side that mates.
- **mistake.threshold**: A move of the Player's own MUST be a Mistake when the win chance after it is 10 or more points below the win chance after the engine's best move, both from the Player's side.
- **mistake.only-own-moves**: Only the Linked Account's moves MAY be Mistakes; the opponent's moves never are.
- **mistake.feeds-training**: Every Mistake MUST be available to 002-training as the source of one Mistake Drill.

**Weakness Areas**

- **weakness.game-phase**: Every Mistake MUST be tagged with one game phase: opening for moves 1 to 12; endgame from the first position with 6 or fewer pieces other than kings and pawns on the board; middlegame otherwise.
- **weakness.rushed-moves**: A Mistake MUST be tagged Rushed Moves when the Player spent less than the Rushed Moves time on it (default 5 seconds in blitz, 10 seconds in rapid) while more than half of the starting clock was left.
- **weakness.time-trouble**: A Mistake MUST be tagged Time Trouble when the Player had less than the Time Trouble share of the starting clock left before the move (default 10%).
- **weakness.missed-wins**: A Game MUST count as a Missed Win when the Player's win chance reached the winning line (default 80%) and the Game ended in a draw or loss; a Mistake MUST be tagged Missed Wins when the win chance after the best move was at or above the winning line.
- **weakness.thresholds-config**: The Rushed Moves time, the Time Trouble share and the winning line MUST be settings, and every computed cost records the values it used.
- **weakness.cost**: Each Weakness Area's cost MUST be the points of win chance it lost per Game over the Player's last 100 Analysed Games (or all of them when fewer). Each Mistake's loss counts toward one area only, the first that applies in this order: Missed Wins, Time Trouble, Rushed Moves, then its game phase. A Missed Win Game with no Missed Wins Mistake adds its peak win chance minus its result (100 win, 50 draw, 0 loss) to Missed Wins. Game Phase is measured as three candidates, opening, middlegame and endgame, each with its own cost.
- **weakness.visible**: The Player MUST be able to see each area's cost, the number of Games it is based on, and the Mistakes behind it.

**Focus**

- **focus.weekly-pick**: At Monday 00:00 in the Player's time zone, the Focus MUST become the candidate with the highest cost, when the Player has at least 10 Analysed Games.
- **focus.explains**: The Player MUST see why the Focus was picked: every candidate's cost side by side.
- **focus.override**: The Player MUST be able to pick any candidate as the Focus; the choice stays until the Player switches back to automatic.
- **focus.too-few-games**: With fewer than 10 Analysed Games, no Focus is picked and the Player MUST see how many more Games are needed.

**Progress**

- **progress.rating-history**: Progress MUST show the Player's chess.com blitz and rapid ratings after each imported Game, over time.
- **progress.area-history**: Progress MUST show each Weakness Area candidate's cost for each week, computed over the 100 Analysed Games before that week's end.
- **progress.target-rating**: The Player MAY set one target rating per time class; Progress MUST show it on that chart with the distance to it, and the Player MUST be able to clear it.

### Key Entities *(include if feature involves data)*

- **Player**: a person signed in to chess-coach; has a time zone, at most one Linked Account, settings (Focus override, target ratings) and the time they last opened the app.
- **Linked Account**: a chess.com username, the Player it belongs to, the Backfill total and state, and the last import check.
- **Game**: one finished chess.com blitz or rapid Game: chess.com ID, both usernames and ratings, time control, end time, result, moves and clock times. One copy, shared by Players who link either username.
- **Analysis**: for one Game, every position's evaluation, best move and continuation, the search budget used, and its state (waiting, running, done, failed).
- **Mistake**: a move of the Linked Account in an Analysed Game that lost 10 or more points; holds the position, the move, the loss, the win chance of every legal move, the clock left, the time spent, its game phase and its Weakness Area tags.
- **Weakness Area cost**: for one Player, one candidate and one week, the cost per Game, the Game count and the thresholds used.
- **Focus**: for one Player and one week, the picked candidate and any override.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **outcome.signup-to-backfill-2min**: A new visitor can sign up, link their chess.com username and see the Backfill start in under 2 minutes.
- **outcome.first-game-10min**: With 10 or fewer Players Backfilling, a new Player's newest Game is Analysed within 10 minutes of linking.
- **outcome.first-drills-10min**: With 10 or fewer Players Backfilling, a new Player whose newest Games have Mistakes has their first Mistake Drills from their own Games ready within 10 minutes of linking.
- **outcome.backfill-3h**: With one Player Backfilling, a 300-Game Backfill, with the checks of its Mistakes, finishes within 3 hours. Its Games alone take about 2 hours; the checks run between them (`queue.mistakes-before-next-game`), so "Your Games are analysed" shows after both. This trades a later Backfill done for `outcome.first-drills-10min`.
- **outcome.combinations-after-backfill**: With one Player and no other engine work, the Combination checks of a 300-Game Backfill's Mistakes finish within 3 hours after the Backfill is done; about 2 hours is expected.
- **outcome.new-game-30min**: 95% of new Games of active Players are Analysed within 30 minutes of the Game ending.
- **outcome.chesscom-polite**: Fewer than 1% of requests to chess.com in a week are refused, and none are made in parallel.
- **outcome.new-game-confirmed-recall**: On a reference set of at least 16 Games, the new-Game search finds at least 90% of the Mistakes that a 5,000,000-node search confirms, with at most 5% extra (docs/adr/0005).
- **outcome.new-game-6min**: With no Backfill running, a new Game of about 80 positions is Analysed within 6 minutes of being imported.
- **outcome.combination-backlog-done**: With no Backfill running, the Combination checks of 1,149 existing Mistakes finish within 6 hours.
- **outcome.no-lost-games**: Every Game in a Linked Account's import window ends Analysed or failed-and-reported; none stays waiting for more than 24 hours with the engine idle.

## Assumptions

- The thresholds in `weakness.rushed-moves`, `weakness.time-trouble` and `weakness.missed-wins`, the one-area-per-Mistake order in `weakness.cost`, and treating each game phase as its own Focus candidate are recommended defaults written for this spec; the grilling settled the areas but not these numbers. They are settings so they can change without a new spec.
- The game-phase rule (opening to move 12, endgame at 6 or fewer pieces other than kings and pawns) is a simple fixed rule chosen to match the Repertoire depth in 003.
- "Active Player" means opened the app in the last 7 days.
- The Focus override lasts until the Player switches back to automatic, not one week.
- chess.com Game data is public, so storing Games of usernames no Player currently links is acceptable. A Game and its Analysis are kept while any Player has it linked or set aside, and deleted when none does.
- chess.com allows unlimited one-at-a-time requests (its Published-Data API page); no written per-app quota exists.
- Sign-up needs iOS 16.4 or later because older iOS cannot show the captcha.
- The fast budget has no recall target until the Backfill is redesigned. Measured on 8 Games, both colours, it finds 84.6% of the 1,000,000-node Mistakes with 10.6% extra (research.md R1), and 82.1% of the Mistakes a 5,000,000-node search confirms on 16 Games (docs/adr/0005).
- The contact address sent to chess.com is a role address for the app, not a person's address.
