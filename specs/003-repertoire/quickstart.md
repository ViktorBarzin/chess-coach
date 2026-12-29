# Quickstart: Repertoire

Setup as in [001 quickstart](../001-games-and-analysis/quickstart.md). The seed needs no other process: it runs the app's explorer job against an in-process fake explorer and the fake engine, and never calls lichess or chess.com.

```sh
DATABASE_URL=... bun run build && DATABASE_URL=... bun run migrate
DATABASE_URL=... bun run seed:repertoire     # Player "openings": 60 fixture Games, Backfill done, Repertoire built
DATABASE_URL=... DEV_USER=openings PORT=3100 bun run dev
```

The seed prints the first Opening Drill IDs. To run the jobs against the fake explorer as the jobs pod would:

```sh
bun run fake-explorer --port 3198 --token local-token    # replays test/fixtures/explorer/, else synthetic answers
DATABASE_URL=... EXPLORER_BASE_URL=http://127.0.0.1:3198 LICHESS_TOKEN=local-token bun run jobs
DATABASE_URL=... bun run fake-engine                    # answers engine jobs, `position` ones included
```

## Check

1. `/repertoire`: a White and a Black tree; a corrected move carries its mark; an explorer reply ends after one Player answer (US1.1 to US1.5).
2. Make two Opening Drills due, quoting each ID since position keys hold spaces: `DATABASE_URL=... bun run seed:repertoire -- --due "o:white:<key>:<uci>" --due "o:white:<key>:<uci>"`. Open `/session`: one line per due leaf, played from move 1, opponent moves at once (US2.1, US2.2).
3. Play a wrong move: it is taken back with "Not your repertoire move. Try again." and the board stays; tap Hint twice, play the move; on a later move tap Show answer, then Reset: the line starts again from move 1 (US2.7 to US2.10).
4. On `/repertoire`, open a named position, an unnamed side line below it and the start position: the name and ECO code, the inherited name, and none; the family's note; the main line with your next move highlighted (US5.1 to US5.4).
5. Replace a move, add a reply, remove a reply; with `bun run jobs` running, the build 10 s after each edit fills the tree below it, and a second `bun run seed:repertoire` rebuilds from the Games; the edits stay (US3.1 to US3.4).
6. `bun run test` and `bun run test:e2e` pass.

## Before go-live

`bun scripts/measure-explorer-limit.ts` with the real token, at most 200 requests; write the result to `app_setting` `explorer.min_interval_ms`.
