# Feature Specification: Repertoire

**Feature Branch**: none, specs live on `main`

**Created**: 2026-12-28

**Status**: Approved (grilling session, 2026-12-28); opening names, style notes, main line, Tries, Hint, Reset and Show answer in line play added by Viktor's feedback, 2026-12-29; the Review at the end of a line and the one-screen Repertoire page added by Viktor's feedback, 2026-12-29

**Input**: User description: "The Repertoire is built from the moves the Player plays most often in their Games, corrected by the Analysis where they made a Mistake, and extended with opponent replies common at the Player's rating band from the lichess opening explorer. The Player can edit any move. Opening Drills are played as whole lines from move 1, with the app playing the opponent, and each of the Player's moves is scheduled on its own. Lines go to move 12 or until the Player's Games stop reaching them."

## Scope and boundaries

This spec covers the Repertoire: how it is built, how the Player sees and edits it, what it tells the Player about each opening, and how Opening Drills are played and judged.

- **001-games-and-analysis** supplies the Games and their Analysis. The Repertoire never asks chess.com for anything itself.
- **002-training** puts due Opening Drills into the Session, gives the Review that ends a line (`review.*`) and the app-wide layout rules (`layout.*`), counts new ones toward the daily new limit, and schedules them with the same FSRS rules and grades as every Drill. Focus rules do not apply to Opening Drills (002 `focus-rule.not-openings`).
- **004-offline** makes browsing, editing and drilling the Repertoire work with no connection, and owns how edits from several devices are merged. Building and extending the Repertoire need the server.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A Repertoire from my own Games (Priority: P1)

When the Backfill finishes, the Player finds a Repertoire for White and one for Black, made of the moves they actually play, with any move that the Analysis found to be a Mistake replaced by the engine's best move, and with the opponent replies they are likely to meet at their level.

**Why this priority**: Without the Repertoire there are no Opening Drills.

**Independent Test**: Build the Repertoire for a Player with known Games and check its moves, its corrections, its opponent replies and its depth.

**Acceptance Scenarios**:

1. **US1.1** **Given** a Player whose Backfill has finished, **When** they open the Repertoire, **Then** they see one tree for White and one for Black.
2. **US1.2** **Given** a position the Player reached in at least 2 Games with them to move, **When** the Repertoire is built, **Then** the Repertoire move there is the move they played most often, ties broken by the higher win chance.
3. **US1.3** **Given** the Player's most played move in a position lost 10 or more points of win chance in the Analysis, **When** the Repertoire is built, **Then** the Repertoire move there is the engine's best move, marked as a correction.
4. **US1.4** **Given** a line in the tree, **When** it reaches move 12 or a position the Player's Games reached fewer than 2 times, **Then** the line ends there.
5. **US1.5** **Given** a position in the tree with the opponent to move, **When** players at the Player's rating band often answer with a move the Player's Games never met, **Then** that reply is added with the engine's best move as the Player's answer, and that branch ends after the answer.
6. **US1.6** **Given** the Player opens a position in the tree, **When** they look at it, **Then** they see how many of their Games reached it and their results from there.

---

### User Story 2 - Play my lines (Priority: P1)

In the Session, an Opening Drill is a whole line played from the first move. chess-coach plays the opponent's moves; the Player plays theirs. A wrong move is taken back with "Not your repertoire move. Try again."; the Player can ask for a Hint, Reset to the line's first move or tap Show answer. Each of the Player's moves is scheduled on its own, so lines are chosen to cover the moves that are due.

**Why this priority**: This is how the Repertoire is trained.

**Independent Test**: Make two Repertoire moves due, run the Session and check that a line covering them is played from move 1 and that each Player move gets its own Answer.

**Acceptance Scenarios**:

1. **US2.1** **Given** Repertoire moves are due, **When** the Session reaches Opening Drills, **Then** it plays the fewest lines that cover all due moves, each from move 1.
2. **US2.2** **Given** an Opening Drill line, **When** it is the opponent's turn, **Then** chess-coach plays the opponent's move from the line within half a second.
3. **US2.3** **Given** an Opening Drill line, **When** the Player's first Try is the Repertoire move, **Then** that move is Solved and the line goes on.
5. **US2.5** **Given** a line was played, **When** the Answers are recorded, **Then** each Player move in it has its own Answer, whether it was due or not.
6. **US2.6** **Given** an opponent reply has several Player branches below it, **When** lines are chosen, **Then** branches that are not due are not played.
7. **US2.7** **Given** an Opening Drill line, **When** the Player plays a move that is not the Repertoire move, **Then** the move is taken back, the board stays at that position, "Not your repertoire move. Try again." shows, the Repertoire move is not revealed, and that move's Answer is graded Again.
8. **US2.8** **Given** an Opening Drill line waiting for the Player's move, **When** they tap Hint once, **Then** the piece of the Repertoire move is highlighted; **When** they tap Hint again, **Then** its target square is marked too; and when they then play it with no wrong Try first, that move's Answer is graded Hard.
9. **US2.9** **Given** an Opening Drill line played part way, **When** the Player taps Reset, **Then** the board goes back to the line's first move and the line is played again from there, and the moves already answered in this line get no second Answer.
10. **US2.10** **Given** an Opening Drill line waiting for the Player's move, **When** they tap Show answer, **Then** the Repertoire move is played on the board, that move's Answer is graded Again, and the line goes on.
11. **US2.11** **Given** an Opening Drill line whose last move was just played, **When** the line ends, **Then** the board stays at the line's last position and the Review opens: Back, Forward and Replay step through the line's moves one half-move per tap, Forward stops at the line's last move, and Next moves on.

---

### User Story 3 - Edit my Repertoire (Priority: P2)

The Player disagrees with a move, or wants to prepare for a reply, and changes the tree.

**Why this priority**: Players own their openings, but the built tree is usable without edits.

**Independent Test**: Change a Player move, add and remove an opponent reply, rebuild, and check the edits stay.

**Acceptance Scenarios**:

1. **US3.1** **Given** a Player move in the tree, **When** the Player replaces it with another legal move, **Then** the tree below it is rebuilt from the new move and the new move becomes a new Opening Drill.
2. **US3.2** **Given** a position with the opponent to move, **When** the Player adds a reply, **Then** it is added with the engine's best move as the Player's answer, which the Player can change.
3. **US3.3** **Given** an opponent reply in the tree, **When** the Player removes it, **Then** it and everything below it leave the tree and their Opening Drills leave the Session.
4. **US3.4** **Given** the Player edited a move, **When** the Repertoire is rebuilt from new Games, **Then** the edited move and the Player's removals stay as the Player left them.
5. **US3.5** **Given** the Player wants the built move back, **When** they reset an edit, **Then** the move returns to what the Games and Analysis give.

---

### User Story 4 - The Repertoire keeps up with my Games (Priority: P3)

As the Player keeps playing, the Repertoire follows the moves they now play, without touching what they edited.

**Why this priority**: Keeps the Repertoire true over months; a stale tree is still useful for weeks.

**Independent Test**: Add Games in which the Player switches to another move, run the weekly rebuild, and check the change.

**Acceptance Scenarios**:

1. **US4.1** **Given** the Player now plays a different move most often in a position they did not edit, **When** the weekly rebuild runs, **Then** the Repertoire move changes, the old move's Opening Drill leaves the Session and the new move becomes a new Opening Drill.
2. **US4.2** **Given** the weekly rebuild, **When** nothing in the Player's Games changed the tree, **Then** no Opening Drill changes and no schedule moves.

---

### User Story 5 - Know what I am playing (Priority: P2)

On the Repertoire page the Player sees which opening a position belongs to, what kind of game it leads to, and the moves of their line from there, so the tree reads as openings and not as a list of moves.

**Why this priority**: Viktor found the Repertoire page unclear without this; training works without it.

**Independent Test**: Open positions of a fixture Repertoire in the Sicilian Najdorf, an unnamed side line and the start position, and check the name, the ECO code, the note and the move list.

**Acceptance Scenarios**:

1. **US5.1** **Given** a Repertoire position that the lichess openings list names, **When** the Player opens it, **Then** they see that opening's name and ECO code.
2. **US5.2** **Given** a Repertoire position that the list does not name, **When** the Player opens it, **Then** they see the name and ECO code of the last named position on the line that leads to it.
3. **US5.3** **Given** a position whose opening family has a style note, **When** the Player opens it, **Then** they see the 2 to 3 sentence note on the opening's style and typical plans.
4. **US5.4** **Given** a Repertoire position, **When** the Player opens it, **Then** they see the Repertoire main line from that position as a move list, with the move they play next highlighted.
5. **US5.5** **Given** a 390 by 844 viewport, **When** the Player opens a Repertoire position whose note and main line are long, **Then** the page does not scroll: the name, the board and the Player's move are on screen, and the main line and the note are in tabs below the board.

### Edge Cases

- Two move orders reach the same position: the position appears once in the tree, under both move orders, and its Opening Drill is one Drill.
- The Player has fewer than 2 Games in a colour: that colour's tree holds only the first moves they played, or is empty with a note.
- The opening explorer cannot be reached or refuses requests: the tree is built without new opponent replies and they are added on a later rebuild.
- An added opponent reply leads to a position the Player's Games also reach later: their own move wins over the engine's best move.
- The Player replaces a move with one that loses many points: allowed; the Player sees the loss once when making the edit.
- A Player edits the same move on two devices while offline: the later edit wins (004).
- The Player changes their Linked Account: the tree is rebuilt from the new Games; edits to positions the new Games still reach are kept.
- No position on the line to a position is named, such as the start position: no opening name, ECO code or note shows.
- The opening family has no style note: the name and ECO code show without a note.
- A position reached by several move orders: its name comes from the line through the parent most of the Player's Games came from, the same line the main line and the Session use.
- The Player taps Hint after a wrong Try: the Hint shows; the move's grade stays Again.
- The Player leaves in the middle of a line: the Answers of the moves already answered, including a wrong first Try, are kept.
- In a line, a wrong Try that is within 5 points of win chance of the Repertoire move is still taken back; the message also says it was a good move but not the Repertoire move.

## Requirements *(mandatory)*

### Functional Requirements

**Building**

- **repertoire.per-colour**: Each Player MUST have one Repertoire for White and one for Black.
- **repertoire.built-after-backfill**: The Repertoire MUST be built when the Backfill finishes and rebuilt weekly after that.
- **repertoire.most-played**: In each position the Player reached with them to move in at least 2 Games, the Repertoire move MUST be the move they played most often there, ties broken by the higher win chance.
- **repertoire.corrected**: When that move lost 10 or more points of win chance in the Analysis, the Repertoire move MUST be the engine's best move instead, marked as a correction.
- **repertoire.depth**: A line MUST end at move 12 or at the first position the Player's Games reached fewer than 2 times, whichever comes first.
- **repertoire.transpositions**: Positions MUST be identified by the position itself, so move orders that reach the same position share its Repertoire move and its Opening Drill.
- **repertoire.opponent-replies**: At each position in the tree with the opponent to move, the Repertoire MUST add every reply played in at least 5% of blitz and rapid games at the Player's rating band in the lichess opening explorer, when the Player's Games do not already hold it.
- **repertoire.reply-answer**: An added reply MUST get the engine's best move as the Player's answer, unless the Player's own Games give one, and the branch MUST end after that answer.
- **repertoire.rating-band**: The Player's rating band MUST be the explorer band that holds the Player's puzzle rating from 002 `puzzle.player-rating`, together with the band above it.
- **repertoire.position-stats**: Each position MUST show how many of the Player's Games reached it and their wins, draws and losses from there.

**Opening explorer use**

- **explorer.server-token**: Requests to the opening explorer MUST be made by the server with the app's own lichess sign-in token; Players never need a lichess account.
- **explorer.cached**: Each explorer answer MUST be kept and reused for 30 days; the same position and band MUST NOT be asked twice in that time.
- **explorer.one-at-a-time**: Explorer requests MUST be made one at a time across all Players and MUST pause for at least 1 minute after a refusal.
- **explorer.measured-limit**: The request pace MUST be a setting, set during the build from the explorer's measured limit.

**Editing**

- **edit.replace-move**: The Player MUST be able to replace any of their Repertoire moves with another legal move; the tree below it is rebuilt from the new move.
- **edit.add-reply**: The Player MUST be able to add an opponent reply at any position in the tree, answered by the engine's best move until the Player changes it.
- **edit.remove-reply**: The Player MUST be able to remove an opponent reply and everything below it.
- **edit.sticks**: A rebuild MUST NOT change a move the Player replaced or bring back a reply the Player removed.
- **edit.reset**: The Player MUST be able to reset an edit, after which the move follows the Games and Analysis again.
- **edit.shows-loss**: When a replacement move is 10 or more points of win chance below the engine's best, the Player MUST see that loss before confirming.

**Opening information**

- **opening-info.name**: Each Repertoire position MUST show the opening name and ECO code of the last position named by the lichess openings list on the line that leads to it, the position itself included.
- **opening-info.style-note**: For about 60 main opening families, a position in that family MUST show a 2 to 3 sentence note on the opening's style and typical plans; the notes are written once and stored in the app, and no text is generated while the app runs.
- **opening-info.fits-screen**: The Repertoire page MUST follow 002 `layout.no-scroll`: the opening name and ECO code, the board and the Player's move stay on screen, and the main line and the style note go in tabs below the board, the main line open first.
- **opening-info.main-line**: Each Repertoire position MUST show the Repertoire main line from that position to the end of the line as a move list, following the Player's move and, at each opponent position, the reply the Player's Games met most, with the Player's next move highlighted.

**Opening Drills**

- **opening-drill.per-move**: Each Player move in the Repertoire MUST be one Opening Drill, scheduled on its own.
- **opening-drill.new-move-new-drill**: When a Repertoire move changes, by rebuild or edit, the old move's Opening Drill MUST leave the Session with its Answers kept, and the new move MUST become a new Opening Drill.
- **opening-drill.line-play**: Opening Drills MUST be played as whole lines from move 1, with chess-coach playing the opponent's moves from the line.
- **opening-drill.cover-due**: The Session MUST play the fewest lines that cover all due Opening Drills, and MUST NOT play branches that hold none.
- **opening-drill.solve**: A Player move in a line MUST be Solved only when the first Try at it is the Repertoire move and Show answer was not used. After a wrong first Try, its verdict MUST say why: "Your first Try was not the best move, so this counts as Not solved."
- **opening-drill.wrong-try**: A Try that is not the Repertoire move MUST be taken back at once, with the board staying at that position, "Not your repertoire move. Try again." shown and the Repertoire move not revealed; when the Try is within 5 points of win chance of the Repertoire move, the message MUST also say it was a good move.
- **opening-drill.hint**: Hint MUST work in two steps for the Player's next move in a line: the first tap highlights the piece of the Repertoire move, the second also marks its target square.
- **opening-drill.reset**: Reset MUST put the board back to the line's first move, after which the line is played again from there.
- **opening-drill.show-answer**: Show answer MUST play the Repertoire move on the board, leave that move not Solved and let the line go on.
- **opening-drill.grades**: A move's Answer MUST be Good when its first Try is the Repertoire move with no Hint, Hard when it is after a Hint with no wrong Try first, and Again after a wrong first Try or Show answer; a later Try never improves it.
- **opening-drill.answers-every-move**: Every Player move played in a line MUST be recorded as one Answer to its own Opening Drill, saved as soon as its grade is final; a move played again after Reset adds no second Answer in that line.
- **opening-drill.review**: When a line ends, the board MUST stay at its last position and the line MUST end in the Review of 002 (`review.at-end`, `review.step`, `review.replay`, `review.move-list`, `review.next`), over the line's moves from its first move; a line has no engine continuation, so Forward stops at its last move.
- **opening-drill.new-limit**: New Opening Drills MUST count toward the daily new limit of 002, in the order of how often the Player's Games reached the position, most often first.

### Key Entities *(include if feature involves data)*

- **Repertoire position**: a position in one colour's tree: the position, the moves that lead to it, how often the Player's Games reached it and their results.
- **Repertoire move**: the Player's move in a position: the move, where it came from (most played, correction, explorer reply answer, Player edit) and its Opening Drill.
- **Opponent reply**: a move in the tree for the opponent: where it came from (the Player's Games, the explorer with its share, Player edit).
- **Repertoire edit**: one change by the Player: replace a move, add a reply, remove a reply or reset, with when it was made.
- **Explorer answer**: the explorer's reply counts for one position and rating band, with when it was fetched.
- **Opening name**: an entry of the lichess openings list: ECO code, name and the moves that reach its position. The family is the part of the name before the colon.
- **Opening note**: the fixed 2 to 3 sentence text on one opening family's style and typical plans.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **outcome.ready-after-backfill**: The Repertoire is ready within 10 minutes after the Backfill finishes.
- **outcome.covers-own-games**: For a Player with 300 Games, the Repertoire holds the position after the Player's 5th move in at least 60% of those Games.
- **outcome.explorer-polite**: Over a week, fewer than 1% of explorer requests are refused, and no position and band is asked twice within 30 days.
- **outcome.edit-survives**: 100% of Player edits survive every later rebuild until the Player resets them.
- **outcome.opponent-reply-fast**: In line play, the opponent's move appears within half a second of the Player's move.

## Assumptions

- Solving an Opening Drill needs the Repertoire move itself, not any move within 5 points; the grilling settled the 5-point rule for Drills in general, and a different good move would leave the line. This is a recommended default.
- Opening names, ECO codes, the style notes, the main line, and Tries, Hint, Reset and Show answer in line play were settled by Viktor on 2026-12-29. The lichess openings list is public domain (CC0), so it can be stored and served (research R6).
- The Review at the end of a line, the one-screen page and the tabs for the main line and the note were settled by Viktor on 2026-12-29; opening the main line tab first is a recommended default.
- The style notes are written once in English when the feature is built; they describe the opening family, not the Player's position, so they do not conflict with 002 `solve.no-explanations`.
- The 5% reply share, ending an explorer branch after the Player's answer, and the minimum of 2 Games for a position are recommended defaults; the grilling settled the sources and the depth but not these numbers.
- Engine best moves for positions that no Game reached (explorer replies, Player edits) come from the same server engine and search budget as 001.
- The lichess opening explorer needs a lichess sign-in token held by the server; its rate limit is not published and is measured during the build.
- The rating band uses the puzzle rating of 002, which takes lichess and chess.com ratings as equal for v1.
