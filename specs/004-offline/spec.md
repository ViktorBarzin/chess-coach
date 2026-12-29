# Feature Specification: Offline training

**Feature Branch**: none, specs live on `main`

**Created**: 2026-12-28

**Status**: Approved (grilling session, 2026-12-28; ADR 0002); Combinations offline added by Viktor's feedback, 2026-12-29 (ADR 0004)

**Input**: User description: "Everything except import and analysis works with no connection. Data is mirrored to the device automatically, a 'Ready Offline' indicator shows when the device has it all, and 200 puzzles per Weakness Area are kept on the device. Answers are an append-only log with IDs made on the device, written to disk before they are shown as saved, and merged on the server by ID. Next dates are replayed from the log on both sides. Repertoire edits are logged the same way, and the later edit to a move wins."

## Scope and boundaries

This spec covers training with no connection, on any of the Player's devices, and how what the Player does offline reaches the server and their other devices without loss.

- **001-games-and-analysis**, **002-training** and **003-repertoire** define what the Player can do. This spec makes the parts that need no server work offline, with the same results as online.
- These need a connection and are out of scope offline: sign-up and the first sign-in on a device, linking or changing the Linked Account, importing and analysing Games, building and extending the Repertoire, turning reminders on or off, and deleting the account. With no connection the device keeps the Analysis, Drills and Repertoire it last received.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Train on a plane (Priority: P1)

The Player opens chess-coach on their phone with no connection and does their whole Session: Mistake, Opening and Puzzle Drills, with the Focus rules, including a Missed Wins play-out. They also browse their Repertoire, edit a move, and look at Progress and their Analysed Games.

**Why this priority**: Training on a plane is a stated requirement, and the reason ADR 0002 exists.

**Independent Test**: Make a device Ready Offline, cut the connection, close and reopen the app, and do a full Session and a Repertoire edit.

**Acceptance Scenarios**:

1. **US1.1** **Given** a device that is Ready Offline, **When** the Player opens the app with no connection, including after closing it fully, **Then** it opens on today's Session.
2. **US1.2** **Given** no connection, **When** the Player does a Session, **Then** every Drill kind and every Focus rule works as it does online, including the Missed Wins play-out.
3. **US1.3** **Given** no connection, **When** the Player answers a Drill, **Then** the Answer is shown as saved only after it is stored on the device, and it survives the app being closed straight after.
4. **US1.4** **Given** no connection, **When** the Player opens the Repertoire, Progress or an Analysed Game, **Then** they see what the device last received, with the time of the last sync.
5. **US1.5** **Given** no connection, **When** the Player tries something that needs the server, **Then** they are told it needs a connection, and nothing they did offline is lost.
6. **US1.6** **Given** no connection and a Mistake Drill whose Combination checks the device holds, **When** the Player plays the Combination on the engine line and then leaves it with another right move, **Then** each move is judged, each reply played and the Review shown as online, with no request to the server.

---

### User Story 2 - Nothing is lost when I reconnect (Priority: P1)

Back online, everything the Player did offline reaches the server by itself, and their other devices pick it up.

**Why this priority**: An Answer lost to a sync bug breaks trust in the schedule; the health app lost logged sets this way.

**Independent Test**: Answer Drills offline, reconnect, and check the server and a second device hold every Answer and the same next dates.

**Acceptance Scenarios**:

1. **US2.1** **Given** Answers stored offline, **When** the device reconnects, **Then** they reach the server within 1 minute without any action from the Player.
2. **US2.2** **Given** an upload was cut off half way, **When** the device sends the same Answers again, **Then** the server holds each Answer once.
3. **US2.3** **Given** the Player trained offline on a phone and a tablet, **When** both reconnect, **Then** the server and both devices hold every Answer from both.
4. **US2.4** **Given** both devices hold the same Answers, **When** each works out a Drill's next date, **Then** both and the server give the same date.
5. **US2.5** **Given** the Player has Answers not yet sent, **When** they look at the sync status, **Then** they see how many are waiting.
6. **US2.6** **Given** the Player edited the same Repertoire move on two devices offline, **When** both reconnect, **Then** the edit made later wins on every device.

---

### User Story 3 - Ready Offline (Priority: P2)

The Player can see at a glance whether their device holds everything needed to train with no connection, and what is still missing.

**Why this priority**: Lets the Player check before a flight.

**Independent Test**: Start from an empty device, watch the indicator go from missing to Ready Offline, then add new Games on the server and watch it update.

**Acceptance Scenarios**:

1. **US3.1** **Given** a signed-in device online, **When** the mirror is complete, **Then** the indicator shows Ready Offline.
2. **US3.2** **Given** a device that is not Ready Offline, **When** the Player taps the indicator, **Then** they see what is missing and how far the download has got.
3. **US3.3** **Given** a Ready Offline device, **When** new Drills or Analysis appear on the server, **Then** they are mirrored without any action and the indicator shows the change until done.
4. **US3.4** **Given** a Ready Offline device, **When** the Player looks at puzzles kept on the device, **Then** at least 200 unseen puzzles are kept for each Weakness Area candidate.

### Edge Cases

- The device's clock is wrong: Answers keep the device time; next dates follow from it on every side, so the result is the same everywhere even if the date is off.
- The sign-in expired while the device was offline: Answers stay on the device and are sent after the Player signs in again; signing in never clears them.
- The Player signs out with Answers not yet sent: they are warned and can cancel; if they sign out anyway, the Answers are sent first when a connection exists, and otherwise kept until the same Player signs in again.
- The browser clears the app's storage: the device mirrors everything again from the server; Answers not yet sent are gone, which the Player is warned about when the browser does not grant lasting storage.
- An iPhone where the app is not on the home screen: iOS may clear its storage after some days without use, so Ready Offline asks the Player to add it to the home screen.
- A new app version arrives while offline: the old version keeps working; the new one takes over at the next launch online, or sooner when the Player taps Update now, and reads everything the old one stored.
- The Player changed their Linked Account on another device while this one was offline: the device's Answers to the old account's Drills are accepted and kept with those set-aside Drills.
- Two tabs on one device: they share one store, and only one sends at a time.
- A Repertoire edit offline touches a move the server's rebuild changed meanwhile: the Player's edit wins because edits always beat rebuilds (003 `edit.sticks`).

## Requirements *(mandatory)*

### Functional Requirements

**Offline use**

- **offline.cold-start**: A signed-in device that is Ready Offline MUST open the app, after a full close, with no connection.
- **offline.full-training**: With no connection the Player MUST be able to do the whole Session of 002, with every Drill kind and every Focus rule, and browse and edit the Repertoire of 003, and view Progress and Analysed Games of 001.
- **offline.says-needs-connection**: Actions that need the server MUST say so when offline and MUST NOT lose anything already done.
- **offline.shows-last-sync**: Views showing server data MUST show when the device last received it.

**Mirror**

- **mirror.automatic**: Whenever the device is online and signed in, it MUST mirror the Player's Drills, Answers, Repertoire, Analysed Games with their Mistakes, Weakness Area costs, Focus, Progress and settings, with no action from the Player.
- **mirror.puzzle-reserve**: The device MUST keep at least 200 unseen puzzles for each Weakness Area candidate, matched to the Player's rating as in 002, and top them up when online.
- **mirror.combination**: The device MUST hold each Mistake's Combination checks (001 `analysis.combination-checks`) with its Drill once the server has them, and the device engine of `mirror.engine` MUST judge Combination moves off the engine line, so a Combination plays offline as online (002 `combo.*`).
- **mirror.engine**: The device MUST keep the engine used for Missed Wins play-outs, so play-outs work offline.
- **mirror.incremental**: After the first mirror, only what changed MUST be sent to the device.
- **mirror.lasting-storage**: The app MUST ask the browser for lasting storage and MUST tell the Player when it is refused.

**Ready Offline**

- **ready.indicator**: The app MUST show Ready Offline when everything in `mirror.automatic`, `mirror.puzzle-reserve` and `mirror.engine` is on the device and up to the server's latest change the device has heard of, and MUST show what is missing otherwise.
- **ready.ios-home-screen**: On iPhone and iPad, Ready Offline MUST NOT show unless the app runs from the home screen, and the app MUST explain why.

**Answer log**

- **log.saved-after-disk**: An Answer MUST be shown as saved only after it is written to the device's storage.
- **log.device-ids**: Each Answer MUST get a unique ID made on the device when it is given.
- **log.append-only**: Answers MUST only be added, never changed or removed, on the device and on the server, except all together when 001 removes the Player's data.
- **log.merge-by-id**: The server MUST merge Answers by ID, so sending an Answer again has no effect.
- **log.all-devices**: Every device of the Player MUST receive the Answers given on their other devices.
- **log.auto-send**: Answers MUST be sent without Player action within 1 minute of a connection being available.
- **log.pending-count**: The Player MUST be able to see how many Answers are waiting to be sent.

**Schedule replay**

- **replay.no-stored-dates**: The device and the server MUST NOT store a Drill's next date as a fact of its own; each MUST work it out from the Drill's Answers.
- **replay.same-everywhere**: The device and the server MUST work out the same next date from the same Answers, ordering them by the time given and then by ID.

**Edits and settings**

- **edits.logged**: Repertoire edits MUST be logged like Answers: device-made ID, written to the device before shown as saved, merged on the server by ID.
- **edits.later-wins**: When two edits touch the same Repertoire move, the one made later MUST win, ties broken by ID.
- **settings.logged**: The Player's settings that work offline (Focus override, target ratings, daily new limit, reminder time) MUST be logged the same way, the later change winning.

**Sign-in and storage safety**

- **safety.offline-session**: A device signed in once MUST stay usable offline until the Player signs out, whatever the age of its sign-in.
- **safety.keep-unsent**: Answers and edits not yet sent MUST survive sign-in expiry and MUST be sent after the next sign-in by the same Player.
- **safety.signout-warns**: Signing out with unsent Answers or edits MUST warn the Player first.
- **safety.version-upgrade**: A new app version MUST read everything stored by the previous version.

### Key Entities *(include if feature involves data)*

- **Log entry**: one Answer, Repertoire edit or settings change: device-made ID, the Player, the device, when it was made, what it holds, and whether the server has it.
- **Mirror state**: for one device, the point up to which it holds the server's changes, and what is still missing for Ready Offline.
- **Puzzle reserve**: the unseen puzzles kept on one device per Weakness Area candidate.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **outcome.no-lost-answers**: In 1,000 automated runs mixing offline training on two devices, cut uploads, resends and reconnects, no Answer or edit is lost or counted twice.
- **outcome.same-dates**: For every Drill in those runs, the device and the server give the same next date.
- **outcome.offline-open-3s**: With no connection, the app opens to today's Session within 3 seconds on a mid-range phone.
- **outcome.ready-in-5min**: After the Backfill, a new device becomes Ready Offline within 5 minutes on a home connection.
- **outcome.device-under-50mb**: The full mirror for a Player with 300 Games takes less than 50 MB on the device.
- **outcome.sync-1min**: Answers given offline reach the server within 1 minute of the connection coming back.

## Assumptions

- Settings changes being logged and merged like Repertoire edits extends ADR 0002, which names Answers and Repertoire edits; without it a Focus override made offline could not count.
- The order of Answers uses the device's clock; a device with a wrong clock gives odd dates but the same dates everywhere.
- iOS keeps an installed home-screen app's storage; a site in a browser tab may lose it after some days without use.
- Training the same Drill on two devices offline is rare; both Answers count, as ADR 0002 decides.
