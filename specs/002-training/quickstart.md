# Quickstart: Training

Setup as in [001 quickstart](../001-games-and-analysis/quickstart.md), then:

```sh
bun run seed:training     # fixture Player with 40 ready Mistakes, 1,000 fixture puzzles (840 import), Focus = endgame
DEV_USER=fixture PORT=3100 bun run dev
```

## Check

1. Open `/session`: due Drills first, then up to 10 new, then endgame extras; the header estimates about 15 minutes (US1.1, US2.5).
2. Play the fixture's best move on a Drill with no Combination: Solved, the Review opens at the position after it and nothing moves by itself (US1.3, US1.17, US7.1). On the next Drill play a move 6 points worse: it is taken back with "Not the best move. Try again." and no line plays; find the move: the Review opens, the Drill is not Solved and comes back once at the end, also after a reload in between (US1.4, US1.6, US1.9, US1.15).
3. On a three-move puzzle: tap Hint twice (piece, then target square), find two moves, tap Reset: the board is back at the start; tap Show answer: the board shows the solution's last position and the Review opens (US1.10, US1.11, US1.14, US1.16).
4. Settings, Focus override Rushed Moves: the board waits 5 s, and again after a wrong Try; Time Trouble: a 10 s clock keeps running across a wrong Try and runs out to not Solved (US2.1, US2.2, US2.7, US2.8).
5. Focus Missed Wins, fixture won position: play-out runs against the on-device engine and ends at 90% or 15 moves (US2.3, US2.4).
6. On the fixture Mistake with a 3-move Combination: find move 1, the reply plays, "Move 2 of 3"; play the other right move at move 2: the device engine replies; make a wrong Try at move 3, then find it: graded Hard. In the Review step Back, Forward into the engine's continuation, Replay and Next (US6.1 to US6.5, US7.2 to US7.6).
7. At 390 by 844, open every tab and More's pages: no page scrolls; through a Drill the board and the button row never move (US8.1 to US8.4).
8. Turn reminders on for the next minute in Chrome; one notification arrives; finish the Session and set it again; none arrives (US5.1, US5.2).
9. `bun run test` and `bun run test:e2e` pass.
