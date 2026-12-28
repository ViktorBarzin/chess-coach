# Quickstart: Training

Setup as in [001 quickstart](../001-games-and-analysis/quickstart.md), then:

```sh
bun run seed:training     # fixture Player with 40 ready Mistakes, 1,000 fixture puzzles (840 import), Focus = endgame
DEV_USER=fixture PORT=3100 bun run dev
```

## Check

1. Open `/session`: due Drills first, then up to 10 new, then endgame extras; the header estimates about 15 minutes (US1.1, US2.5).
2. Play the fixture's best move: Solved, line replays; play a move 6 points worse: not Solved, and the Drill comes back once at the end (US1.3, US1.4, US1.6).
3. Settings, Focus override Rushed Moves: the board waits 5 s; Time Trouble: a 10 s clock runs out to not Solved (US2.1, US2.2).
4. Focus Missed Wins, fixture won position: play-out runs against the on-device engine and ends at 90% or 15 moves (US2.3, US2.4).
5. Turn reminders on for the next minute in Chrome; one notification arrives; finish the Session and set it again; none arrives (US5.1, US5.2).
6. `bun run test` and `bun run test:e2e` pass.
