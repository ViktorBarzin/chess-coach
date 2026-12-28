# Quickstart: Repertoire

Setup as in [001 quickstart](../001-games-and-analysis/quickstart.md), with the fake explorer:

```sh
bun run fake-explorer --port 3198     # replays test/fixtures/explorer/
EXPLORER_BASE_URL=http://127.0.0.1:3198 bun .output/entrypoints/jobs.js
bun run seed:repertoire               # fixture Player, 300 Games, Backfill done
```

## Check

1. `/repertoire`: a White and a Black tree; a corrected move carries its mark; an explorer reply ends after one Player answer (US1.1 to US1.5).
2. Make two moves due (`bun run seed:due -- o:white:...`), open `/session`: one line per due leaf, played from move 1, opponent moves at once (US2.1, US2.2).
3. Play a wrong move: the Repertoire move is shown with the within-5-points note, and the line waits for it (US2.4).
4. Replace a move, add a reply, remove a reply; run `bun run job repertoire.build`; the edits stay (US3.1 to US3.4).
5. `bun run test` and `bun run test:e2e` pass.

## Before go-live

`bun scripts/measure-explorer-limit.ts` with the real token, at most 200 requests; write the result to `app_setting` `explorer.min_interval_ms`.
