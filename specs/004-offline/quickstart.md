# Quickstart: Offline training

Setup as in [001 quickstart](../001-games-and-analysis/quickstart.md) with `bun run seed:repertoire`, then build and serve the production bundle so the service worker registers:

```sh
bun run build && DEV_USER=fixture PORT=3100 bun run start
```

## Check

1. Open http://127.0.0.1:3100 in Chrome; the indicator moves to Ready Offline (US3.1).
2. DevTools, Network offline; close the tab, open the URL again; today's Session opens (US1.1).
3. Answer three Drills, including a Missed Wins play-out, edit a Repertoire move; each shows saved (US1.2, US1.3).
4. Open a second profile as the same `DEV_USER`, offline too, answer two Drills and edit the same move later.
5. Go online in both; within a minute `SELECT count(*) FROM log_entry` grows by the six entries, both profiles show all five Answers and the later edit (US2.1, US2.3, US2.6).
6. `bun test src/client/sync` runs the 1,000 seeded runs; `bun run test:e2e -- offline` passes.

## Before go-live

On a real iPhone with the app on the home screen: Ready Offline, flight mode, cold start, one Session; `homelab ios shot` for each step.
