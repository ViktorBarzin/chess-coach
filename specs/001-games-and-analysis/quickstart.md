# Quickstart: Games and analysis

Validation guide. Details live in [data-model.md](data-model.md) and [contracts/](contracts/).

## Prerequisites

- Bun 1.5.0, Python 3.13 with `uv`, the Stockfish 19 binary on `PATH` as `stockfish`.
- A throwaway Postgres: `export DATABASE_URL=$(devpg start --image postgres:18)`.

## Run

```sh
bun install && bun run build && bun run migrate
DEV_USER=me PORT=3100 CHESSCOM_BASE_URL=http://127.0.0.1:3199 bun run dev   # fake chess.com from test/fixtures
bun run fake-chesscom --port 3199
bun .output/entrypoints/jobs.js
(cd engine && uv run python -m chess_coach_engine)
```

## Check

1. Open http://127.0.0.1:3100, link `fixtureplayer`; the Backfill bar shows the fixture's Game count (US1.3, US2.2).
2. Watch `engine_job`: the newest Game finishes first (US2.3); `SELECT count(*) FROM mistake WHERE ready` grows.
3. Add a Game to the fake's current month; within one cron tick it is imported with priority 0 and analysed before the remaining Backfill (US3.1).
4. Kill the engine mid-Game and restart it; the Game is analysed again and `mistake` has no duplicates (US3.3).
5. `bun run test`, `bun run test:e2e`, `(cd engine && uv run pytest)` all pass; `bun scripts/check-scenario-tests.ts` lists no scenario without a test.

## Before go-live

- `engine/bench/recall.py` on a cluster node (research R1).
- Check the current month's `ETag` changes after a new Game (research R4).
