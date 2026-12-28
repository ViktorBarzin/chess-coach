# Feature Specification: Repertoire

**Feature Branch**: none, specs live on `main`

**Created**: 2026-12-28

**Status**: Approved (grilling session, 2026-12-28)

**Input**: User description: "The Repertoire is built from the moves the Player plays most often in their Games, corrected by the Analysis where they made a Mistake, and extended with opponent replies common at the Player's rating band from the lichess opening explorer. The Player can edit any move. Opening Drills are played as whole lines from move 1, with the app playing the opponent, and each of the Player's moves is scheduled on its own. Lines go to move 12 or until the Player's Games stop reaching them."

## Scope and boundaries

This spec covers the Repertoire: how it is built, how the Player sees and edits it, and how Opening Drills are played and judged.

- **001-games-and-analysis** supplies the Games and their Analysis. The Repertoire never asks chess.com for anything itself.
- **002-training** puts due Opening Drills into the Session, counts new ones toward the daily new limit, and schedules them with the same FSRS rules and grades as every Drill. Focus rules do not apply to Opening Drills (002 `focus-rule.not-openings`).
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

In the Session, an Opening Drill is a whole line played from the first move. chess-coach plays the opponent's moves; the Player plays theirs. Each of the Player's moves is scheduled on its own, so lines are chosen to cover the moves that are due.

**Why this priority**: This is how the Repertoire is trained.

**Independent Test**: Make two Repertoire moves due, run the Session and check that a line covering them is played from move 1 and that each Player move gets its own Answer.

**Acceptance Scenarios**:

1. **US2.1** **Given** Repertoire moves are due, **When** the Session reaches Opening Drills, **Then** it plays the fewest lines that cover all due moves, each from move 1.
2. **US2.2** **Given** an Opening Drill line, **When** it is the opponent's turn, **Then** chess-coach plays the opponent's move from the line within half a second.
3. **US2.3** **Given** an Opening Drill line, **When** the Player plays the Repertoire move, **Then** that move is Solved and the line goes on.
4. **US2.4** **Given** an Opening Drill line, **When** the Player plays another move, **Then** that move is not Solved, the Player sees the Repertoire move and whether their move was within 5 points of it, and must play the Repertoire move to go on.
5. **US2.5** **Given** a line was played, **When** the Answers are recorded, **Then** each Player move in it has its own Answer, whether it was due or not.
6. **US2.6** **Given** an opponent reply has several Player branches below it, **When** lines are chosen, **Then** branches that are not due are not played.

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

### Edge Cases

- Two move orders reach the same position: the position appears once in the tree, under both move orders, and its Opening Drill is one Drill.
- The Player has fewer than 2 Games in a colour: that colour's tree holds only the first moves they played, or is empty with a note.
- The opening explorer cannot be reached or refuses requests: the tree is built without new opponent replies and they are added on a later rebuild.
- An added opponent reply leads to a position the Player's Games also reach later: their own move wins over the engine's best move.
- The Player replaces a move with one that loses many points: allowed; the Player sees the loss once when making the edit.
- A Player edits the same move on two devices while offline: the later edit wins (004).
- The Player changes their Linked Account: the tree is rebuilt from the new Games; edits to positions the new Games still reach are kept.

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

**Opening Drills**

- **opening-drill.per-move**: Each Player move in the Repertoire MUST be one Opening Drill, scheduled on its own.
- **opening-drill.new-move-new-drill**: When a Repertoire move changes, by rebuild or edit, the old move's Opening Drill MUST leave the Session with its Answers kept, and the new move MUST become a new Opening Drill.
- **opening-drill.line-play**: Opening Drills MUST be played as whole lines from move 1, with chess-coach playing the opponent's moves from the line.
- **opening-drill.cover-due**: The Session MUST play the fewest lines that cover all due Opening Drills, and MUST NOT play branches that hold none.
- **opening-drill.solve**: A Player move in a line MUST be Solved only when it is the Repertoire move.
- **opening-drill.wrong-move**: After another move, the Player MUST see the Repertoire move and whether their move was within 5 points of win chance of it, and MUST play the Repertoire move to go on.
- **opening-drill.answers-every-move**: Every Player move played in a line MUST be recorded as an Answer to its own Opening Drill.
- **opening-drill.new-limit**: New Opening Drills MUST count toward the daily new limit of 002, in the order of how often the Player's Games reached the position, most often first.

### Key Entities *(include if feature involves data)*

- **Repertoire position**: a position in one colour's tree: the position, the moves that lead to it, how often the Player's Games reached it and their results.
- **Repertoire move**: the Player's move in a position: the move, where it came from (most played, correction, explorer reply answer, Player edit) and its Opening Drill.
- **Opponent reply**: a move in the tree for the opponent: where it came from (the Player's Games, the explorer with its share, Player edit).
- **Repertoire edit**: one change by the Player: replace a move, add a reply, remove a reply or reset, with when it was made.
- **Explorer answer**: the explorer's reply counts for one position and rating band, with when it was fetched.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **outcome.ready-after-backfill**: The Repertoire is ready within 10 minutes after the Backfill finishes.
- **outcome.covers-own-games**: For a Player with 300 Games, the Repertoire holds the position after the Player's 5th move in at least 60% of those Games.
- **outcome.explorer-polite**: Over a week, fewer than 1% of explorer requests are refused, and no position and band is asked twice within 30 days.
- **outcome.edit-survives**: 100% of Player edits survive every later rebuild until the Player resets them.
- **outcome.opponent-reply-fast**: In line play, the opponent's move appears within half a second of the Player's move.

## Assumptions

- Solving an Opening Drill needs the Repertoire move itself, not any move within 5 points; the grilling settled the 5-point rule for Drills in general, and a different good move would leave the line. This is a recommended default.
- The 5% reply share, ending an explorer branch after the Player's answer, and the minimum of 2 Games for a position are recommended defaults; the grilling settled the sources and the depth but not these numbers.
- Engine best moves for positions that no Game reached (explorer replies, Player edits) come from the same server engine and search budget as 001.
- The lichess opening explorer needs a lichess sign-in token held by the server; its rate limit is not published and is measured during the build.
- The rating band uses the puzzle rating of 002, which takes lichess and chess.com ratings as equal for v1.
