# Feature Specification: Training

**Feature Branch**: none, specs live on `main`

**Created**: 2026-12-28

**Status**: Approved (grilling session, 2026-12-28); Tries, Hint, Reset and Show answer added by Viktor's feedback, 2026-12-29

**Input**: User description: "A daily Session of about 15 minutes: the Drills due today plus extra Drills for the Focus. Mistake Drills from the Player's own Mistakes, Opening Drills from the Repertoire, Puzzle Drills from the lichess puzzle collection. FSRS scheduling, Solve within 5 points of the engine's best move, then show the engine's best move and line. The Focus changes how Drills are played. A first-run Session of puzzles while the Backfill runs, and an opt-in daily reminder."

## Scope and boundaries

This spec covers what the Player does every day: the Session, the Drills in it, how an answer is judged, how the next date of a Drill is set, the Focus play rules, Puzzle Drills, the first run and reminders.

- **001-games-and-analysis** supplies Mistakes (position, move, loss, the win chance of every legal move, best move and line, Weakness Area tags), the current Focus, and the Player's rating. This spec does not change how they are found.
- **003-repertoire** supplies Opening Drills and says how they are played and judged. This spec only puts due Opening Drills into the Session and schedules them like any Drill.
- **004-offline** makes everything here work with no connection and owns how Answers are stored, sent and merged. This spec states each rule once; 004 guarantees the device and the server apply it the same way. Reminders need the server and are the one part of this spec that does not run offline.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Daily Session of Mistake Drills (Priority: P1)

The Player opens chess-coach and starts today's Session. Each Mistake Drill shows a position from one of their own Games, just before they went wrong. They play a move. A wrong move goes back at once with "Not the best move. Try again.", and the Player tries again, asks for a Hint, Resets the board or taps Show answer. When they find the move, or tap Show answer, chess-coach plays the engine's best move and its continuation. Drills they miss on the first Try come back sooner; Drills they solve come back later.

**Why this priority**: Replaying one's own Mistakes on a schedule is the core of the product.

**Independent Test**: With a Player who has Mistakes, start a Session, answer Drills right and wrong, use Hint, Reset and Show answer, and check the Tries, the shown lines, the grades and the next dates.

**Acceptance Scenarios**:

1. **US1.1** **Given** a Player with due Drills, **When** they start today's Session, **Then** it holds the due Drills, most overdue first, then new Drills, sized to about 15 minutes.
2. **US1.2** **Given** a Mistake Drill, **When** it is shown, **Then** the board shows the position before the Mistake from the Player's side, with the Player to move.
3. **US1.3** **Given** a Mistake Drill, **When** the Player's first Try is a move whose win chance is at most 5 points below the best move's, **Then** the Drill is Solved.
4. **US1.4** **Given** a Mistake Drill, **When** the Player's first Try is a move more than 5 points below the best move, **Then** the Drill is not Solved, even when a later Try finds a right move.
6. **US1.6** **Given** a Drill the Player did not Solve, **When** the Session continues, **Then** that Drill comes back once more later in the same Session, and its next date after the Session is sooner than if it had been Solved.
7. **US1.7** **Given** a Player who leaves in the middle of a Session, **When** they come back the same day, **Then** the Session continues where they left it with every given Answer kept.
8. **US1.8** **Given** a Player who finished today's Session, **When** they ask for more, **Then** they get extra Drills for the Focus.
9. **US1.9** **Given** a Mistake or Puzzle Drill, **When** the Player plays a move that is not right, **Then** the move is taken back, the board returns to the position before it, "Not the best move. Try again." shows, and no line is played.
10. **US1.10** **Given** a Drill waiting for a move, **When** the Player taps Hint once, **Then** the piece that makes the right move is highlighted; **When** they tap Hint again, **Then** its target square is marked too.
11. **US1.11** **Given** a Puzzle Drill in which the Player found some of the solution's moves, **When** they tap Reset, **Then** the board goes back to the Drill's start position and they play the puzzle again from its first move.
12. **US1.12** **Given** a Drill not yet ended, **When** the Player taps Show answer, **Then** the board goes back to the Drill's start position and plays the engine's best move and its continuation, or the puzzle's solution, and the Drill is not Solved.
13. **US1.13** **Given** a Mistake Drill, **When** the Player finds a right move, **Then** the board plays the engine's best move and its continuation, and the Player sees the move they played in the Game; no written explanation is shown.
14. **US1.14** **Given** a Drill, **When** the Player finds the right move after a Hint and with no wrong Try first, **Then** the Drill is Solved and its Answer is graded Hard.
15. **US1.15** **Given** a Drill whose first Try was wrong, **When** the Player then finds the right move, uses a Hint or taps Show answer, **Then** its Answer stays graded Again, and leaving and coming back does not undo that.

---

### User Story 2 - Focus play rules (Priority: P1)

The Focus changes how Drills are played, so the Player trains the habit behind the weakness and not only the position.

**Why this priority**: The rules are what makes a Focus week different from an ordinary week.

**Independent Test**: Set each Focus in turn and play a Session; check the wait, the clock, the play-out and the phase filter.

**Acceptance Scenarios**:

1. **US2.1** **Given** the Focus is Rushed Moves, **When** a Mistake or Puzzle Drill is shown, **Then** the board does not take a move for 5 seconds and shows the countdown.
2. **US2.2** **Given** the Focus is Time Trouble, **When** a Mistake or Puzzle Drill is shown, **Then** a clock runs, and if it reaches zero before the Player moves, the Drill is not Solved.
3. **US2.3** **Given** the Focus is Missed Wins and the Player Solves a Drill whose position after their move is at or above the winning line, **When** the verdict shows, **Then** the Player plays the position out against the engine on their device until their win chance reaches 90% or they have made 15 moves.
4. **US2.4** **Given** a Missed Wins play-out, **When** the Player's win chance reaches 90% within 15 moves, **Then** the Drill is Solved; **When** it does not, **Then** it is not Solved.
5. **US2.5** **Given** the Focus is the endgame phase, **When** extra Focus Drills are added, **Then** they come only from endgame Mistakes and endgame puzzles.
6. **US2.6** **Given** any Focus, **When** an Opening Drill is played, **Then** no Focus rule applies to it.
7. **US2.7** **Given** the Focus is Rushed Moves, **When** a wrong Try is taken back or the Player taps Reset, **Then** the board again takes no move for 5 seconds and shows the countdown.
8. **US2.8** **Given** the Focus is Time Trouble, **When** the Player makes a wrong Try, taps Hint or taps Reset, **Then** the clock keeps running from where it was and is not restarted.

---

### User Story 3 - Puzzle Drills top up the Focus (Priority: P2)

When the Player has no more own Mistakes left to add for their Focus, chess-coach adds puzzles from the public lichess collection that match the Focus and sit near the Player's rating.

**Why this priority**: Keeps a Focus week full for Players with few Mistakes in that area.

**Independent Test**: Give a Player a Focus with two own Mistakes; check the Session adds them first, then matching puzzles near their rating.

**Acceptance Scenarios**:

1. **US3.1** **Given** a Focus whose own new Mistake Drills are used up, **When** the Session still has time left, **Then** it adds Puzzle Drills whose themes match the Focus and whose rating is within 150 points of the Player's rating.
2. **US3.2** **Given** a Puzzle Drill, **When** it is played, **Then** chess-coach plays the opponent's moves and the Player must find each of the puzzle's moves; it is Solved only when each is found with no wrong Try.
3. **US3.3** **Given** a Puzzle Drill was answered once, **When** later Sessions are built, **Then** it is scheduled like every other Drill, and a puzzle the Player has seen is never added again as new.

---

### User Story 4 - First run while the Backfill runs (Priority: P1)

A new Player links their account and can train at once: chess-coach shows the Backfill progress and a Session of puzzles near their chess.com rating. As their newest Games finish Analysis, their own Mistake Drills appear.

**Why this priority**: The first minutes decide whether a new Player stays.

**Independent Test**: Link a new account, start training before any Game is Analysed, and see Mistake Drills appear in the Session once the first Game is Analysed.

**Acceptance Scenarios**:

1. **US4.1** **Given** a Player who has just linked their account, **When** no Game is Analysed yet, **Then** they see the Backfill progress bar and can start a Session of Puzzle Drills near their chess.com rating, mixed across themes.
2. **US4.2** **Given** a first-run Session in progress, **When** a Game finishes Analysis, **Then** its Mistake Drills join the Session after the current Drill, without a reload.
3. **US4.3** **Given** a Player with no blitz or rapid Games, **When** they train, **Then** they get Puzzle Drills near a rating of 1500 until their first Game is Analysed.

---

### User Story 5 - Daily reminder (Priority: P3)

The Player can ask for one notification a day at a time they choose, telling them how many Drills are due.

**Why this priority**: Helps the daily habit; training works without it.

**Independent Test**: Turn reminders on for a time a few minutes ahead and receive one; finish the Session first and receive none.

**Acceptance Scenarios**:

1. **US5.1** **Given** reminders are off, **When** the Player turns them on and picks 19:00, **Then** they get one notification each day within 5 minutes of 19:00 in their time zone, saying how many Drills are due.
2. **US5.2** **Given** the Player finished today's Session before the reminder time, **When** the time comes, **Then** no reminder is sent.
3. **US5.3** **Given** an iPhone where chess-coach is not on the home screen, **When** the Player tries to turn reminders on, **Then** they are shown how to add it to the home screen and told that iOS 16.4 or later is needed.
4. **US5.4** **Given** reminders are on, **When** the Player turns them off, **Then** no more are sent.

### Edge Cases

- More Drills are due than fit in 15 minutes: the Session takes the most overdue ones; the rest stay due and come first tomorrow.
- No Drill is due and there is no Focus: the Session fills with new Mistake Drills, then Puzzle Drills mixed across themes.
- The Player plays a promotion or castling: the board offers promotion choices; castling by king move is accepted.
- A Drill position where the best move is a mate: a move that keeps a forced mate within 5 points of win chance Solves it, as the rule says.
- Two tabs on one device run a Session: Answers from both are kept, and a Drill answered in one tab is skipped in the other.
- The Player's time zone changes: the day boundary follows the device's current time zone.
- The Player changes their Linked Account: Drills from the old account's Games leave the Session and keep their Answers; they return with their schedule intact if the Player links that account again (`link.switch-back` in 001). When the Player deletes their account, Drills and Answers go with it.
- A Missed Wins play-out is left half way: the Drill is not Solved.
- A Missed Wins Drill whose right move is found only on a later Try, or shown by Show answer, is already not Solved: no play-out runs.
- The Player taps Hint after a wrong Try: the Hint shows; the grade stays Again.
- The Player leaves in the middle of a Drill after a wrong Try: its Answer, graded Again, is already saved; the Drill counts as answered and comes back once later as the Session's retry.
- A Time Trouble clock runs out while the Player is still trying: the Drill ends not Solved and the line plays, as after Show answer.
- In a Puzzle Drill, a wrong Try at a later move takes back only that move: the board returns to the position before it, with the moves found so far kept. Reset is the way back to the start.
- Reset clears the Hint marks from the board; a Hint already used still counts for the grade.
- The stored win chance after the Solving move is already 90% or more: the play-out still runs. The 90% line is judged by the device engine after each of the Player's play-out moves, so one move that keeps the win Solves it.
- A reminder delivery fails because the subscription expired: the subscription is dropped and the Player sees that reminders are off.

## Requirements *(mandatory)*

### Functional Requirements

**Session**

- **session.daily**: Each Player MUST have one Session per day, the day starting at midnight in the Player's time zone.
- **session.contents**: A Session MUST hold, in order: due Drills, most overdue first; then new Drills, up to the daily new limit (default 10), newest Game first and the Focus first; then extra Focus Drills.
- **session.time-budget**: A Session MUST be sized to about 15 minutes from the Player's recent time per Drill (default 40 seconds per Drill before there is history); due Drills that do not fit stay due.
- **session.focus-extras**: Extra Focus Drills MUST be own new Mistake Drills of the Focus beyond the new limit first, then Puzzle Drills for the Focus.
- **session.no-focus-fill**: With no Focus, any time left MUST be filled with new Mistake Drills, then Puzzle Drills mixed across themes.
- **session.retry-missed**: A Drill not Solved MUST come back once more later in the same Session.
- **session.resume**: Leaving and coming back the same day MUST continue the same Session with every Answer kept.
- **session.more**: After the Session is done, the Player MUST be able to ask for more Drills for the Focus.
- **session.includes-openings**: Due Opening Drills from 003 MUST be part of the Session and count toward its time.

**Drills**

- **drill.from-mistake**: Each Mistake MUST become one Mistake Drill when its Game is Analysed.
- **drill.mistake-board**: A Mistake Drill MUST show the position before the Mistake, from the Player's side, with the Player to move.
- **drill.game-context**: When a Drill ends, the Player MUST see the move they played in the Game and be able to open the Game on chess.com.

**Solve and Answer**

- **solve.within-5-points**: A move MUST count as right in a Mistake Drill when its win chance is at most 5 points below the win chance of the engine's best move, using the win chances 001 stored for every legal move.
- **solve.puzzle-moves**: In a Puzzle Drill a move MUST count as right only when it is the solution's move at that step, and on the last move any mate in one also counts; chess-coach plays the opponent's moves; the Drill is found when every move of the solution is found.
- **solve.first-try**: A Drill MUST be Solved only when the first Try at each move the Player must find is right and Show answer was not used; a Drill whose right move is found only on a later Try ends not Solved. Its verdict MUST say why: "Your first Try was not the best move, so this counts as Not solved."
- **solve.wrong-try**: A Try that is not right MUST be taken back at once: the board returns to the position before it, shows "Not the best move. Try again." and waits for another Try; no line is played.
- **solve.hint**: Hint MUST work in two steps for the move the Player must find next: the first tap highlights the piece that makes the right move, which is the engine's best move or the solution's move, and the second tap also marks its target square.
- **solve.reset**: Reset MUST put the board back to the Drill's start position, also in the middle of a Puzzle Drill, after which the Player plays from the first move again; Reset adds no Answer and changes no grade.
- **solve.show-answer**: Show answer MUST end the Drill not Solved.
- **solve.line-on-end**: The engine's best move and its continuation, or the puzzle's solution, MUST be played out on the board from the Drill's start position only when the Drill ends: the Player found the right move or moves, tapped Show answer, or ran out of Time Trouble clock; never after a wrong Try.
- **solve.no-explanations**: A Drill MUST NOT show a written or generated explanation of its position.
- **answer.records**: Each Answer MUST record the move or moves played, the time taken, whether it Solved the Drill, the grade, whether the first Try was wrong, how many Hint steps were used, whether Show answer was used, the Focus rule in effect, and when it was given.
- **answer.one-per-showing**: Each time a Drill is shown in a Session it MUST give exactly one Answer, whatever the number of Tries, Hints and Resets.
- **answer.when-final**: The Answer MUST be saved as soon as its grade is final: at the first wrong Try, at Show answer, when the clock runs out, or when the Drill is Solved; for a Missed Wins Drill, after the play-out.
- **answer.immutable**: Answers MUST never be changed or removed, except all together when the Player deletes their account.

**Scheduling**

- **schedule.fsrs**: The next date of a Drill MUST be set by the FSRS method from that Drill's Answers alone, aiming at 90% recall.
- **schedule.grades-tries**: An Answer MUST count as Good when the Drill was Solved with the engine's best move or the puzzle's moves and no Hint, Hard when it was Solved with another right move or after any Hint, and Again when it was not Solved: a wrong first Try, Show answer, the clock run out or a failed play-out. A later Try never improves the grade.
- **schedule.same-result**: The same Answers MUST give the same next date wherever it is worked out.
- **schedule.new-limit**: The daily new limit MUST be a Player setting, default 10.

**Focus play rules**

- **focus-rule.rushed-wait**: While the Focus is Rushed Moves, each Mistake and Puzzle Drill MUST take no move for the first 5 seconds and MUST show the countdown.
- **focus-rule.rushed-each-try**: While the Focus is Rushed Moves, the board MUST again take no move for 5 seconds, with the countdown, after each wrong Try is taken back and after each Reset.
- **focus-rule.time-trouble-clock**: While the Focus is Time Trouble, each Mistake and Puzzle Drill MUST run a clock (default 10 seconds per move to find); a Drill whose clock runs out is not Solved.
- **focus-rule.clock-across-tries**: The Time Trouble clock for a move MUST keep running across Tries; a wrong Try, a Hint or a Reset MUST NOT restart it.
- **focus-rule.missed-wins-playout**: While the Focus is Missed Wins, a Mistake or Puzzle Drill whose position after the Player's Solving move is at or above the winning line MUST continue as a play-out against an engine running on the device, until the Player's win chance reaches 90% or they have made 15 moves; the Drill is Solved only if 90% is reached.
  - If the device engine cannot start, the Drill is graded on the first move alone.
- **focus-rule.phase-filter**: While the Focus is a game phase, extra Focus Drills MUST come only from that phase.
- **focus-rule.not-openings**: Focus rules MUST NOT apply to Opening Drills.

**Puzzle Drills**

- **puzzle.source**: Puzzle Drills MUST come from the public lichess puzzle collection.
- **puzzle.match**: A Puzzle Drill for an area MUST have a theme mapped to that area and a rating within 150 points of the Player's rating.
- **puzzle.player-rating**: The Player's rating for puzzles MUST be their rating after their newest Game in the time class they played most in their last 100 Games, or 1500 with no Games.
- **puzzle.top-up-only**: Puzzle Drills for a Focus MUST be added only when the Player's own new Mistake Drills for that Focus are used up.
- **puzzle.never-new-twice**: A puzzle the Player has seen MUST NOT be added again as new.

**First run**

- **firstrun.puzzle-session**: Before the Player's first Game is Analysed, the Session MUST be made of Puzzle Drills near the Player's rating, mixed across themes, shown with the Backfill progress bar.
- **firstrun.mistakes-join**: When a Game finishes Analysis during a Session, its Mistake Drills MUST join that Session after the current Drill without a reload.

**Reminders**

- **reminder.opt-in**: Reminders MUST be off until the Player turns them on and picks a time of day.
- **reminder.daily**: With reminders on, the Player MUST get one notification a day within 5 minutes of the chosen time in their time zone, giving the number of Drills due and nothing else about them.
- **reminder.skip-done**: A reminder MUST NOT be sent on a day whose Session the server knows is finished.
- **reminder.ios-install**: On an iPhone or iPad where chess-coach is not on the home screen, turning reminders on MUST explain how to add it and that iOS 16.4 or later is needed.
- **reminder.off**: The Player MUST be able to turn reminders off at any time; a subscription that the browser reports dead MUST be dropped and the Player shown that reminders are off.

### Key Entities *(include if feature involves data)*

- **Drill**: something the Player is asked to solve again on a schedule. Kind (Mistake, Opening, Puzzle), its source (a Mistake, a Repertoire move, a lichess puzzle), its Weakness Area or theme, and the date it was added. Its next date is never stored as a fact; it follows from its Answers.
- **Answer**: the graded result of one showing of a Drill: the move or moves, the time taken, Solved or not, the grade, a wrong first Try, the Hint steps, Show answer, the Focus rule in effect, and when.
- **Try**: one move the Player plays in search of the move a Drill asks for. A wrong Try is taken back at once.
- **Session**: one day's list of Drills for a Player, with which ones are answered.
- **Puzzle**: one entry of the lichess puzzle collection: position, solution moves, rating and themes.
- **Reminder setting**: on or off, the time of day, and the device subscriptions it is sent to.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **outcome.session-15min**: The median finished Session takes between 12 and 18 minutes.
- **outcome.train-in-2min**: A new Player answers their first Drill within 2 minutes of linking their account.
- **outcome.instant-verdict**: The verdict on a Try, right or taken back, appears within half a second of the move.
- **outcome.due-solved-85**: Over Players who train at least 4 days a week, at least 85% of due Drills reviewed are Solved.
- **outcome.mistakes-replace-puzzles**: Within 1 hour of linking, at least half of a new Player's Session is their own Mistake Drills, when they have 20 or more blitz or rapid Games.
- **outcome.reminder-on-time**: 99% of reminders arrive within 5 minutes of the chosen time.

## Assumptions

- The new limit of 10, the Session time estimate of 40 seconds per Drill, the 10-second clock for Time Trouble, the Good, Hard and Again grades, and applying Focus rules to every Mistake and Puzzle Drill in the Session are recommended defaults; the grilling settled the rules but not these numbers.
- The play-out engine for Missed Wins is the small engine that runs in the browser, so it is weaker than the server engine; its own win chance decides the 90% line.
- A lichess puzzle's solution is the only good move at each step by construction, so judging Puzzle Drills by the solution matches the 5-point rule in practice.
- Puzzle ratings and chess.com ratings use different scales; the plan takes them as equal for v1.
- Reminders on iPhone and iPad need the app on the home screen and iOS 16.4 or later.
- The lichess puzzle collection is public domain (CC0), so it can be stored and served.
- Tries, the two-step Hint, Reset, Show answer, the "Not the best move. Try again." message and the grading of Tries and Hints were settled by Viktor on 2026-12-29.
