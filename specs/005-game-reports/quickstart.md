# Quickstart: Game Reports

## Run

As README "Run locally": a throwaway Postgres, `bun run build && bun run migrate`, then `DEV_USER=<name> PORT=<free port> bun run dev`, with the fake chess.com and fake engine of the e2e stack.

## Validate

1. `bun run check && bun run build && bun run typecheck`
2. `TEST_DATABASE_URL=<admin url> bun run test` and `cd engine && uv run pytest`
3. `TEST_DATABASE_URL=<admin url> bun run test:e2e`; `e2e/game-reports.spec.ts` covers US1 to US6.
4. `bun scripts/check-scenario-tests.ts specs/005-game-reports specs/001-games-and-analysis`: every scenario has a test.
5. Recall (001 `outcome.new-game-confirmed-recall`), on a quiet machine:
   `cd engine && uv run python bench/recall.py --username viktorbarzin --games 16 --nodes 2000000 --threads 4 --confirm-nodes 5000000`
   Expect recall of at least 90% and extras of at most 5%.
6. Live, after the deploy: link a test account, play or wait for a new blitz Game, tap "Check for new Games"; the Game appears within 30 s, its report fills in within 6 minutes, and one notification arrives on a subscribed phone (`homelab ios shot`).
7. Screenshots of the home page and a Game Report at 390 by 844 and 728 wide, before and after.
