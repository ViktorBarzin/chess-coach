# Feature Specification: Game Reports

**Feature Branch**: none, specs live on `main`

**Created**: 2026-12-30

**Status**: Approved (grilling session, 2026-12-30)

**Input**: User description: "Let's add a way to refresh latest games. The goal is to have this experience: the user opens the app and has a way to refresh to fetch and analyse latest games. Maybe even make learnings from it on a game per game basis."

## Scope and boundaries

- This spec covers the Player-started Import Check, the list of the Player's Games, the Game Report of each Game, training one Game's Mistake Drills at once, and the push when new Games are Analysed.
- How Games are imported, how they are Analysed and the search budgets belong to 001; this spec relies on them. The faster new-Game search that makes a Game Report arrive in minutes is `analysis.new-game-search` in 001 (docs/adr/0005).
- How a Drill plays, its grading and its schedule belong to 002; "Train this Game" plays the same Drills.
- What is on the device for offline use belongs to 004; this spec adds nothing to it.
- No text written by a language model: everything in a Game Report comes from the Analysis.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Check for new Games now (Priority: P1)

The Player has just played on chess.com, opens chess-coach and taps "Check for new Games". The app looks at chess.com at once and the status line under the button says what it found and what is still being analysed.

**Why this priority**: It is the experience Viktor asked for. The app already checks on its own, but the Player cannot see it or start it.

**Independent Test**: With a linked account whose last Import Check was 2 minutes ago and one new Game on chess.com, tap the button; the new Game appears in the list as Waiting and the status line counts it.

**Acceptance Scenarios**:

1. **US1.1** **Given** a Player with a Linked Account, online, whose last Import Check finished 2 minutes ago, **When** they tap "Check for new Games", **Then** an Import Check starts at once and the status line shows that it is checking.
2. **US1.2** **Given** an Import Check that found 2 new Games, one being Analysed, **When** the Player looks at the home page, **Then** the status line reads like "Checked just now, 2 new Games, 1 analysing".
3. **US1.3** **Given** the Player tapped the button 30 seconds ago, **When** they look at it, **Then** it is disabled and says when it can be used again.
4. **US1.4** **Given** a Player with no connection, **When** they look at the home page, **Then** the button is disabled with a note that checking needs a connection.
5. **US1.5** **Given** chess.com asked the app to wait, **When** the Player taps the button, **Then** no request goes to chess.com and the status line says when the next check will run.
6. **US1.6** **Given** an Import Check already running for this account, started by the app on its own, **When** the Player taps the button, **Then** no second check starts and the status line follows the running one.

---

### User Story 2 - See my recent Games (Priority: P1)

Under the status line the Player sees their recent Games, newest first, each with its opponent, result, time control, date, state and number of Mistakes. A Game being Analysed says so and gives the minutes left.

**Why this priority**: The list is where a refresh shows its result, and the way into each Game Report.

**Independent Test**: With 25 imported Games in mixed states, open the home page; 20 show newest first with the right states, and "Show more" adds the other 5.

**Acceptance Scenarios**:

1. **US2.1** **Given** a Player with 25 imported Games, **When** they open the home page, **Then** the 20 newest show, newest first, and "Show more" shows the rest.
2. **US2.2** **Given** a Game waiting for the engine, one being Analysed and one Analysed, **When** the list shows them, **Then** they read Waiting, Analysing with about how many minutes are left, and Analysed with the number of the Player's Mistakes.
3. **US2.3** **Given** a Game is Analysed while the list is open, **When** its Analysis finishes, **Then** its row changes to Analysed with its Mistake count without a reload.
4. **US2.4** **Given** the Backfill is running, **When** the Player opens the home page, **Then** the Backfill progress shows above the list and the list shows the Games imported so far.
5. **US2.5** **Given** a Player who switched to another username, **When** they open the list, **Then** only Games of the current Linked Account show.

---

### User Story 3 - Learn from one Game (Priority: P1)

The Player opens a Game from the list and sees its Game Report: the Game on a board they step through, each Mistake marked with the move they played, the engine's best move and the win chance it cost, and what the Game cost in each Weakness Area against their usual.

**Why this priority**: It is the "learnings per Game" Viktor asked for.

**Independent Test**: Open the Game Report of a fixture Game with 3 Mistakes; step to each Mistake and check the move played, the best move, the loss and the Weakness Area summary against the fixture's numbers.

**Acceptance Scenarios**:

1. **US3.1** **Given** an Analysed Game, **When** the Player opens its Game Report, **Then** they see the Game's start position on a board with Back and Forward, and a list of the Player's Mistakes in move order.
2. **US3.2** **Given** a Game Report, **When** the Player taps a Mistake in the list or steps to its move, **Then** the board shows the position before the Mistake, with the move played and the engine's best move marked, and the win chance the move lost.
3. **US3.3** **Given** a Player with at least 10 Analysed Games, **When** they open a Game Report, **Then** they see, for each Weakness Area, what this Game cost and the per-Game average over their last 100 Analysed Games.
4. **US3.4** **Given** a Game still waiting or being Analysed, **When** the Player opens its Game Report, **Then** it shows the moves on the board, says it is being Analysed with about how many minutes are left, and fills in when the Analysis finishes, without a reload.
5. **US3.5** **Given** a Game Analysed at the fast budget, such as a Backfill Game, **When** the Player opens its Game Report, **Then** a note says it had a quick analysis that can miss some Mistakes.
6. **US3.6** **Given** an Analysed Game with no Mistakes of the Player, **When** they open its Game Report, **Then** it says so, still shows the Weakness Area summary and offers no training.

---

### User Story 4 - Train this Game (Priority: P2)

From a Game Report the Player taps "Train this Game" and plays that Game's Mistake Drills straight away, in their plain form.

**Why this priority**: It turns a fresh lesson into practice while the Game is still in mind; the daily Session already covers these Drills later.

**Independent Test**: From the Game Report of a Game with 3 Mistake Drills, under a Rushed Moves Focus, tap "Train this Game"; 3 Drills play with no waiting time, and each saves an Answer that moves its next date.

**Acceptance Scenarios**:

1. **US4.1** **Given** a Game Report with 3 Mistake Drills, **When** the Player taps "Train this Game", **Then** the 3 Drills play in move order, with Tries, Hints, Show answer, Combination and Review as in 002.
2. **US4.2** **Given** the Focus is Rushed Moves, Time Trouble or Missed Wins, **When** the Player trains a Game, **Then** no wait, no clock and no play-out apply.
3. **US4.3** **Given** a Drill not due until next week, **When** the Player answers it in "Train this Game", **Then** its Answer is saved and its next date follows from its Answers, as for any Answer.
4. **US4.4** **Given** the Player finishes "Train this Game", **When** the last Drill's Review ends, **Then** they return to the Game Report.
5. **US4.5** **Given** a Mistake whose Drill is not ready yet because its checks are still queued, **When** the Player taps "Train this Game", **Then** only ready Drills play and the report says how many more come later.

---

### User Story 5 - Told when new Games are Analysed (Priority: P2)

The Player taps "Check for new Games", puts the phone away, and gets one notification when all the Games that check found are Analysed.

**Why this priority**: A new Game takes minutes to Analyse; the Player should not have to keep the app open to find out.

**Independent Test**: With push on, an Import Check that finds 2 new Games sends exactly one notification, after the second one is Analysed, naming 2 Games and their total Mistakes.

**Acceptance Scenarios**:

1. **US5.1** **Given** a Player with a device subscribed to notifications and Game notifications on, **When** every new Game one Import Check found is Analysed, **Then** one notification says how many Games were Analysed and how many Mistakes they had.
2. **US5.2** **Given** that notification is for one Game, **When** the Player taps it, **Then** the app opens that Game's Game Report; for several Games it opens the list.
3. **US5.3** **Given** an Import Check that found only Games that ended more than a day before, or Backfill Games, **When** they are Analysed, **Then** no notification is sent.
4. **US5.4** **Given** the Player turned Game notifications off in Settings, **When** new Games are Analysed, **Then** no notification is sent and reminders are unaffected.
5. **US5.5** **Given** a Player who has never allowed notifications, **When** they tap "Check for new Games", **Then** the app does not ask for permission.

---

### User Story 6 - Reports offline (Priority: P3)

On a device that is Ready Offline the Player opens the list, reads Game Reports and trains a Game with no connection.

**Why this priority**: The app already trains offline (004); reports should not be the one thing that breaks on a plane.

**Independent Test**: With a Ready Offline device, cut the connection, open the list, a Game Report and "Train this Game"; all work, and only the button is disabled.

**Acceptance Scenarios**:

1. **US6.1** **Given** a Ready Offline device with no connection, **When** the Player opens the list and a Game Report, **Then** both show from the device, with when the device last received data.
2. **US6.2** **Given** a Ready Offline device with no connection, **When** the Player trains a Game, **Then** the Drills play and their Answers sync when the connection returns, as in 004.

### Edge Cases

- The Player taps the button while the Backfill is still running: the check runs; Games it finds that the Backfill has not reached yet are new Games under 001's rules.
- The Player has no Linked Account: there is no button and no list; the home page asks them to link one, as today.
- chess.com does not answer or fails: the status line says the check failed and when the app will try again; the button follows its cooldown.
- An Import Check finds no new Games: the status line says "Checked just now, no new Games" and no notification is sent.
- Two Import Checks each find new Games before the first one's Games are Analysed: each sends its own notification when its own Games are Analysed.
- A Game fails to Analyse: its row and its Game Report say the Analysis failed; the notification for its Import Check is sent once the others are done and leaves it out of the counts.
- The minutes-left estimate runs out before the Analysis does: it shows "about 1 min" and never a negative or zero.
- A Game is Analysed again later, such as a Backfill Game picked up as a new Game: its Game Report shows the newest Analysis and drops the quick-analysis note.
- A Player with fewer than 10 Analysed Games: the Weakness Area summary shows this Game's cost without a comparison.
- A Game ended by timeout, resignation or agreement right after a Mistake: the Mistake still shows; the Game's result is chess.com's.
- The app is open and visible on the device when a notification would arrive: the notification is not shown on that device; the list already updates.
- A Drill from the Game is already in today's Session: training it from the report saves an Answer as usual, and the Session then treats it as answered.

## Requirements *(mandatory)*

### Functional Requirements

**Import Check**

- **check.button**: The home page MUST have a "Check for new Games" button for a Player with a Linked Account. Tapping it MUST start an Import Check at once, whatever the time since the last one.
- **check.cooldown**: After the Player starts an Import Check, the button MUST stay disabled for 1 minute and show when it can be used again.
- **check.one-at-a-time**: A tap while an Import Check of the same account is running MUST NOT start a second one; the status line MUST follow the running one.
- **check.respects-backoff**: While chess.com has asked the app to wait, a tap MUST NOT send a request to chess.com, and the status line MUST say when the next check runs.
- **check.offline**: With no connection the button MUST be disabled with a note that checking needs a connection.
- **check.automatic-unchanged**: The automatic Import Checks of 001 `import.active-cadence` MUST keep running as before.
- **status.line**: Under the button the app MUST show the latest Import Check, whoever started it: when it finished (or that it is running or failed), how many new Games it found, and how many of them are still waiting or being Analysed.
- **status.live**: The status line MUST update without a reload as the check finishes and its Games are Analysed.

**Game list**

- **list.recent**: The home page MUST list the Games of the current Linked Account, newest first, 20 at a time, with "Show more" for the next 20.
- **list.row**: Each row MUST show the opponent, the result from the Player's side, the time control, the date, and the state: Waiting, Analysing with about how many minutes are left, Analysed with the number of the Player's Mistakes, or Failed.
- **list.live**: A row MUST change state without a reload when its Game is imported or Analysed.
- **list.with-backfill**: While the Backfill runs, its progress MUST show above the list.
- **list.fits-screen**: The list MUST scroll inside its own panel, so the home page keeps 002 `outcome.one-screen`.
- **list.opens-report**: Tapping a row MUST open that Game's Game Report.

**Game Report**

- **report.board**: The Game Report MUST show the Game on a board the Player steps through with Back and Forward, from the start position to the last move, and MUST let them jump to any Mistake.
- **report.mistakes**: For each Mistake of the Player in the Game, the report MUST show the move played, the engine's best move in that position and the win chance the move lost, and MUST mark both moves on the board at that position.
- **report.weakness-summary**: The report MUST show, for each Weakness Area, what this Game cost and the per-Game average over the Player's last 100 Analysed Games; with fewer than 10 Analysed Games it MUST show this Game's cost alone.
- **report.pending**: For a Game not yet Analysed, the report MUST show its moves, say it is waiting or being Analysed with about how many minutes are left, and fill in without a reload when the Analysis finishes.
- **report.quick-note**: For a Game Analysed at the fast budget, the report MUST say it had a quick analysis that can miss some Mistakes. No action may re-analyse it.
- **report.no-mistakes**: For an Analysed Game with no Mistakes of the Player, the report MUST say so and offer no training.
- **report.from-analysis**: Every fact in a Game Report MUST come from the Game and its Analysis; no generated text.
- **report.eta**: The minutes-left estimate MUST come from the positions still to search and the engine's recent speed, and MUST never show less than 1 minute.

**Train this Game**

- **train.game**: A Game Report with ready Mistake Drills MUST offer "Train this Game", which plays every ready Mistake Drill of the Game, in move order, whether due or not.
- **train.plain**: Drills in "Train this Game" MUST play without the Focus rules of 002 (no wait, no clock, no play-out), and with everything else of 002: Tries, Hints, Reset, Show answer, the Combination and the Review.
- **train.answers-count**: Each Drill played in "Train this Game" MUST save its Answer as in 002, and its next date MUST follow from its Answers.
- **train.pending-drills**: When some of the Game's Mistake Drills are not ready yet, the report MUST say how many come later.
- **train.returns**: When the last Drill ends, the Player MUST return to the Game Report.

**Notifications**

- **push.after-check**: When every new Game that one Import Check found is Analysed or Failed, the Player's subscribed devices MUST get one notification with the number of Games Analysed and their total Mistakes of the Player.
- **push.new-games-only**: Only Games analysed first under 001 `queue.new-games-first` count; an Import Check with none of them MUST send no notification.
- **push.opens**: Tapping the notification MUST open the Game Report for one Game, or the list for several.
- **push.default-on**: Game notifications MUST be on by default for every device already subscribed to notifications, and MUST NOT ask for permission on their own.
- **push.switch**: Settings MUST have a switch for Game notifications, beside the reminder settings and separate from them.
- **push.not-when-open**: A device on which the app is open and visible MUST NOT show the notification.
- **push.once**: Each Import Check MUST send at most one notification per device, even if the server restarts while its Games are Analysed.

**Offline**

- **offline.reports**: On a Ready Offline device with no connection, the list, the Game Reports of Analysed Games and "Train this Game" MUST work from what is on the device, and MUST show when the device last received data (004 `offline.shows-last-sync`).

### Key Entities *(include if feature involves data)*

- **Import Check**: one look at chess.com for one Linked Account; who started it (the app or the Player), when it started and finished, whether it failed, and which new Games it found. Its notification is sent once.
- **Game Report**: what one Analysed Game teaches the Player; built from the Game, its Analysis, its Mistakes and their Drills, and the Player's last 100 Analysed Games. Not stored.
- **Game notification setting**: per Player, on by default, beside the reminder settings.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **outcome.check-feedback-1s**: After a tap on "Check for new Games", the status line shows that a check is running within 1 second.
- **outcome.check-finds-in-30s**: A Game that ended 1 minute before the tap shows in the list within 30 seconds of the tap, when chess.com answers normally.
- **outcome.report-in-6min**: With no Backfill running, a new Game of about 80 positions has its Game Report filled in within 6 minutes of the Import Check that found it (001 `outcome.new-game-6min`).
- **outcome.one-push-per-check**: In e2e, an Import Check that finds 3 new Games sends exactly one notification, after the third is Analysed.
- **outcome.report-one-screen**: At a 390 by 844 viewport, the home page and the Game Report keep 002 `outcome.one-screen` with the largest fixture data.
- **outcome.eta-honest**: For 90% of new Games, the minutes-left estimate shown when the Analysis starts is within 50% of the actual time.

## Assumptions

- The 1-minute cooldown, the 20-row page, the 10-Game minimum for the Weakness Area comparison, the window of the last 100 Analysed Games (the Focus window), notifications on by default, one notification per Import Check, and no notification for Backfill Games were settled by Viktor on 2026-12-30.
- These details are recommended defaults written for this spec: the row shows the date; a failed Game counts in neither the Games nor the Mistakes of the notification; the notification is suppressed on a device where the app is visible; the minutes-left estimate never shows under 1 minute; "Train this Game" plays Drills in move order; the 50% bound on the estimate.
- "Train this Game" plays only Mistake Drills, the Player's own Mistakes of 10 or more points (002); the Game's other moves are for reading in the report.
- Notifications reuse the subscriptions that reminders create (002 `reminder.daily`); a Player who never turned reminders on gets no Game notifications until they allow notifications there.
- The Weakness Area cost of one Game uses the same measure 001 uses to pick the Focus, so the report and the Focus agree.
