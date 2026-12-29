# Implementation Plan: Repertoire

**Branch**: none, `main` | **Date**: 2026-12-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/003-repertoire/spec.md`

## Summary

The server builds a **base tree** per Player and colour from their Games, the Analysis and cached lichess explorer answers. The Player's edits never change the base tree: they are log entries applied on top of it by a pure function, `applyEdits(base, edits)`, that runs on the device and on the server. That one choice gives `edit.sticks` for free (a rebuild replaces only the base) and lets edits work offline (004). Opening Drills, line choice and Answers reuse the scheduler and Session of 002. Opening names come from lichess's CC0 openings list, vendored in the repo and turned into a lookup by position key at build time; the style notes are a hand-written table in the app.

## Technical Context

**Language/Version**: TypeScript 6 on Bun 1.5.0

**Primary Dependencies**: from 001 and 002; `chess.js` for position keys and legality

**Storage**: `repertoire_base` (one document per Player and colour), `explorer_cache`, `repertoire_eval`; edits are `log_entry` rows of kind `repertoire_edit`

**Testing**: `bun test` for the builder, edits and line choice; Playwright for line play and editing

**Target Platform**: as 001

**Project Type**: web application

**Performance Goals**: Repertoire ready within 10 minutes of the Backfill ending; opponent move in line play under 500 ms (local, no network)

**Constraints**: explorer requests one at a time, paced by a measured setting, cached 30 days; the explorer token never reaches the browser

**Scale/Scope**: about 100 to 400 positions per colour per Player

## Constitution Check

Unfilled template; the gates of plan 001 apply. Pass. The lichess token is a free account token.

## Design

### Position key

`positionKey(fen)`: the first four FEN fields, with the en passant square kept only when a capture is legal. Move orders that reach the same position share a node (`repertoire.transpositions`).

### Base tree (`src/domain/repertoire-build.ts`, pure)

```ts
type BaseTree = {
  colour: "white" | "black"; builtAt: string; seq: number;
  nodes: Record<PositionKey, {
    reached: number; results: { w: number; d: number; l: number }; ply: number;
    move?: { uci: string; source: "most_played" | "correction" | "reply_answer" | "edit_extension" };
    replies?: { uci: string; source: "games" | "explorer"; share?: number }[];
  }>;
  explorer: "used" | "unavailable"; // no token, or lichess refused it
};
function buildBase(input: { colour; games; evals; explorer; repertoireEvals; edits; band }): { tree: BaseTree; needs: Need[] };
```

Walk from the start position:

1. Player to move, `reached >= 2`, full move number <= 12 (`repertoire.depth`): the move played most often, ties to the higher win chance from `position_eval` (`repertoire.most-played`). If that move's loss is 10 or more points, use the engine's best move from `position_eval.best` and mark `correction` (`repertoire.corrected`).
2. Opponent to move: replies are the moves the Player's Games met there, each followed while `reached >= 2`. Then every explorer move with share >= 5% at the Player's band that the Games lack is added; its answer is the Player's own move if any Game gives one, else the engine's best from `repertoire_eval`; the branch ends there (`repertoire.opponent-replies`, `repertoire.reply-answer`).
3. Positions that the edits create (a replaced move, an added reply) are expanded the same way from the edited position, so the tree below an edit exists after the next build (`edit.replace-move`, `edit.add-reply`).

`buildBase` returns `needs`: explorer answers and engine evaluations it lacked. The server fetches them (explorer queue, `engine_job` kind `position`, priority 4) and builds again when they arrive. Ties are broken by UCI string, so the same inputs always give the same tree (US4.2).

As built:

- An opponent position lists only the Games' replies whose resulting position the Games reached at least 2 times. The explorer is asked only at opponent positions reached at least 2 times, or created by a replaced move, and only where the answer stays within move 12.
- An answer to an added reply may come from a single Game, and is corrected like any Player move when it lost 10 or more points.
- A colour with fewer than 2 Games gives a tree with only the start position; the page shows the note.
- A position reached by several move orders takes the lowest ply. The walk repeats until nothing changes, so the order of Games does not matter.
- The server reads the evaluations and explorer answers of every position the tree reaches and builds again, at most 8 rounds, until a round reads nothing new. The inputs hash is sha256 of the canonical inputs plus a builder version.

### Edits (`src/domain/repertoire-edits.ts`, pure)

Edit payload: `{colour, positionKey, op: "replace" | "add_reply" | "remove_reply" | "reset", uci?}`. The slot of an edit is `(colour, positionKey, "move")` for `replace` and `reset` of a move, and `(colour, positionKey, uci)` for replies. For each slot the latest edit by `(madeAt, id)` wins (004 `edits.later-wins`); `reset` clears the slot. `applyEdits(base, edits)` returns the effective tree. Below an edited move whose subtree the base does not yet hold, the effective tree ends with a "the rest of this line is being built" mark. buildBase reads the winning edits through the same `winningEdits` function, so the builder and `applyEdits` agree on which edit holds a slot. A replacement that is not a legal move is ignored.

### Opening Drills

- Drill ID `o:<colour>:<positionKey>:<uci>`, one per Player move in the effective tree (`opening-drill.per-move`). When the effective move at a position changes, the old ID stops being listed and a new one appears; the old Answers stay in the log (`opening-drill.new-move-new-drill`). The server writes the matching `drill` rows (add, retire) after each build and each received edit, so 002's reminders and Progress see them.
- `chooseLines(tree, dueIds)` in `src/domain/opening-lines.ts`: for each due node with no due node below it, the path from the start through the most-reached parent of each position; a line stops at its last due move; branches with no due move are not played (`opening-drill.cover-due`).
- Line play in `src/client/drill-player/line.tsx`: the app plays the opponent's moves from the line at once (`opening-drill.line-play`). `judgeLineMove` says whether a Try is the Repertoire move. Per Player move the player keeps `{hints, wrongTry, shown, answered}`, and the move's grade comes from 002's `gradeDrill` with `best: true`, since the Repertoire move is the only right move (`opening-drill.solve`, `opening-drill.grades`).
  - A wrong Try is taken back at once; the board stays at the position and shows "Not your repertoire move. Try again." without the Repertoire move. The on-device engine from 002 then compares the Try with the Repertoire move at 100,000 nodes and, when the gap is at most 5 points, adds "A good move, but not your repertoire move." (`opening-drill.wrong-try`). The same engine check shows the loss before an edit is confirmed (`edit.shows-loss`).
  - Hint step 1 highlights the from-square of the Repertoire move, step 2 adds its to-square (`opening-drill.hint`).
  - Reset sets the board to the line's start and replays it: the app plays the opponent's moves again and the Player plays theirs. Moves whose Answer this line play already saved are judged the same way but write nothing (`opening-drill.reset`).
  - Show answer plays the Repertoire move and the line goes on (`opening-drill.show-answer`).
  - Each Player move gives one Answer, saved when its grade is final: at the first wrong Try, at Show answer, or when the Repertoire move is played. It uses 002's payload with `rule: "none"` and `wrongTry`, `hints` and `shown` as they apply (`opening-drill.answers-every-move`, 002 `answer.when-final`). Leaving mid-line keeps the Answers saved so far.
  - When the line's last move is on the board, `LinePlayer` shows 002's `Review` with `start` the start position, `moves` the line's moves, `drillLength` their count and no continuation, in place of the "Line done" panel; Next is the Review's Next (`opening-drill.review`). The board stays the one Session board (002 `layout.no-shift`).
- New Opening Drills join 002's new limit, ordered by `reached` (`opening-drill.new-limit`). They take turns with new Mistake Drills, a Mistake first, and never join as Focus extras.
- Focus rules are not applied (002 `focus-rule.not-openings`): an Opening Drill never matches a Focus, though its `drill` row carries phase `opening`.

### Opening information on the Repertoire page

```text
assets/chess-openings/a.tsv .. e.tsv  (vendored, CC0)
        │ scripts/make-openings.ts: replay each pgn with chess.js, positionKey()
        ▼
src/domain/openings/openings.gen.json  { [positionKey]: [eco, name] }   (committed)
        │ dynamic import on /repertoire, precached with the other build assets (004)
        ▼
openingAt(path) ─► {eco, name, family, note?} ◄── src/domain/openings/notes.ts
```

- **Data**: the five TSV files of `lichess-org/chess-openings` (columns `eco`, `name`, `pgn`), copied verbatim from commit `48a8c0e` (2026-11-20) into `assets/chess-openings/`, with a `COPYING` file naming the source URL, the commit and the CC0 dedication (research R6). Updating means copying newer files and running the script again.
- **Lookup table**: `scripts/make-openings.ts` replays each `pgn` with chess.js and keys the entry by `positionKey` from `src/domain/position-key.ts`, so keys match the tree's keys; when two entries reach one position, the one with the shorter `pgn`, then the first in file order, wins. It writes `src/domain/openings/openings.gen.json` (about 3,900 entries), which is committed. `openings.test.ts` builds the table again in memory and fails when it differs from the committed file. The JSON is loaded by a dynamic import on the Repertoire route only, so the Session bundle does not grow; as a build asset it is precached by 004's worker, so names show offline.
- **Name**: `openingAt(path)` in `src/domain/openings/index.ts` walks the line to the position backwards, the position first, and returns the first named entry, as the list's README recommends (`opening-info.name`). The line is `pathTo(tree, key)`: from the start through the most-reached parent of each position, the walk `chooseLines` already uses, moved to a shared helper in `opening-lines.ts`. The family is the name before the first colon.
- **Notes**: `src/domain/openings/notes.ts` exports `OPENING_NOTES: Record<Family, string>` for about 60 families, 2 to 3 sentences each on the opening's style and typical plans, written once in English while building this change, plus `NOTE_FAMILY: Record<Family, Family>` that folds variants such as "King's Gambit Accepted" and "King's Gambit Declined" into "King's Gambit" (`opening-info.style-note`). The families are chosen by research R7. A test checks that every key names a family in the vendored list, that each note has 2 or 3 sentences, and that no family has two notes. No text is generated at run time.
- **Main line**: `mainLine(tree, key)` in `opening-lines.ts` follows the effective tree from `key`: the Player's move at Player positions, and at opponent positions the reply with the highest `reached`, then the higher explorer share, then the lower UCI, until the line ends or comes back to a position it already passed (`opening-info.main-line`). The page shows it in SAN with move numbers and highlights the first Player move in it.
- **Page**: `src/components/repertoire/position-view.tsx` shows the name and ECO above the board, the Player's move under it, and below that two tabs, Main line (open first) and Note; the main line is a move list whose moves link to their positions. The tab panel takes the height left above the tab bar and scrolls inside itself when a main line is longer, so the page never scrolls (`opening-info.fits-screen`, 002 `layout.no-scroll`). The colour tabs and the outline fold of `repertoire-view.tsx` stay above the board, the outline closed by default; opened, it scrolls inside its own panel.

### Explorer client (`src/server/explorer.server.ts`)

- `GET https://explorer.lichess.org/lichess?variant=standard&speeds=blitz,rapid&ratings=<band>,<band above>&fen=<fen>` with `Authorization: Bearer <lichess token>` and a User-Agent like 001's (`explorer.server-token`).
- pg-boss queue `explorer` with `localConcurrency: 1`; jobs start at least `explorer.min_interval_ms` apart (`app_setting`, start at 1,000 ms) (`explorer.one-at-a-time`, `explorer.measured-limit`).
- On 429: the queue pauses 60 s, then doubles, as the lichess API asks.
- `explorer_cache` keyed by `(position_key, band)`, used for 30 days (`explorer.cached`). An older answer still builds the tree while its refresh is queued, so its replies and their Opening Drills do not leave the Session in between (US4.2).
- lichess writes castling as king to rook (`e1h1`); the parser turns it into `e1g1`, as the Games write it.
- After a 401 or 403 the refused token is not sent again in that process, and the tree reports the explorer unavailable until the token changes. One ERROR log line per refusal.
- `chess_coach_explorer_responses_total{status}` counts answers by HTTP status, or `network` (`outcome.explorer-polite`).
- Bands: lichess groups 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500; the Player's band is the group holding their puzzle rating, plus the one above (`repertoire.rating-band`).
- Measuring the limit during the build: a script sends requests one at a time with a growing pace on a list of 200 opening positions, stops at the first 429, and records the pace that never refused. Budget: at most 200 requests.

### Build triggers

The `repertoire-build` pg-boss job, singleton per Player, runs when the Backfill ends (`repertoire.built-after-backfill`), weekly with the Focus cron, 10 s after an edit arrives, and when explorer or engine `needs` are filled. An explorer answer queues the Player's build 30 s later. derive's sweep wakes the build of every Player whose stored tree holds a position whose engine `position` job finished since that build, since positions are shared between Players; a partial index on `engine_job (finished_at)` for done `position` jobs keeps that 30 s query small. The sweep also queues a build a day later for each Player whose Backfill is done and who has no Repertoire yet. That job has its own singleton key, `repertoire-sweep:<playerId>`, because a delayed job holds its key's one waiting slot on a stately queue until it starts, and it builds nothing if the Player has a Repertoire by then.

## Project Structure

### Documentation (this feature)

```text
specs/003-repertoire/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── repertoire-api.md
```

### Source Code (repository root)

```text
assets/chess-openings/    # a.tsv .. e.tsv from lichess-org/chess-openings, COPYING (CC0)
src/domain/
├── position-key.ts
├── repertoire-build.ts   repertoire-build.test.ts
├── repertoire-edits.ts   repertoire-edits.test.ts
├── opening-lines.ts      opening-lines.test.ts   # chooseLines, pathTo, mainLine
└── openings/
    ├── index.ts          openings.test.ts        # openingAt
    ├── notes.ts                                  # about 60 style notes
    └── openings.gen.json                         # made by scripts/make-openings.ts
src/server/
├── explorer.server.ts    explorer.server.test.ts
└── repertoire.server.ts  repertoire.server.test.ts
src/client/drill-player/line.tsx
src/routes/repertoire/    # tree view, position stats, edit sheet
scripts/measure-explorer-limit.ts
scripts/make-openings.ts
scripts/rank-opening-families.ts   # one-off, research R7
```

**Structure Decision**: extends plan 001; no new image or Deployment. The vendored openings list goes in the existing top-level `assets/` folder.

## Infra checklist

Vault `secret/chess-coach` gains `lichess_token`, passed to the jobs pod as `LICHESS_TOKEN`. It belongs to a dedicated lichess account for the app (research R2).

## Test strategy

Titles start with the scenario ID and the requirement ID.

| Scenarios | Test file | Layer |
|---|---|---|
| US1.1 to US1.5 | `src/domain/repertoire-build.test.ts` | Bun, fixture Games, evals and explorer answers |
| US1.6 | `e2e/repertoire.spec.ts` | Playwright |
| US2.1, US2.6 | `src/domain/opening-lines.test.ts` | Bun |
| US2.2, US2.3 | `e2e/opening-drill.spec.ts` | Playwright, real on-device engine |
| US2.7 to US2.10 | `src/client/drill-player/line.test.tsx` and `e2e/opening-drill.spec.ts` | happy-dom and Playwright, real on-device engine for the good-move note |
| US2.11 | `src/client/drill-player/line.test.tsx` | happy-dom with fake timers: nothing moves after the line ends; Back, Forward, Replay |
| US2.5 | `src/domain/opening-lines.test.ts` | Bun, Answers per move |
| US3.1 to US3.5 | `src/domain/repertoire-edits.test.ts` and `e2e/repertoire-edit.spec.ts` | Bun and Playwright |
| US4.1, US4.2 | `src/server/repertoire.server.test.ts` | Bun, test database, fixture Games added between builds |
| US5.1, US5.2 | `src/domain/openings/openings.test.ts` and `e2e/repertoire.spec.ts` | Bun and Playwright, named and unnamed fixture paths |
| US5.3 | `src/domain/openings/notes.test.ts` | Bun |
| US5.4 | `src/domain/opening-lines.test.ts`, `src/components/repertoire/position.test.ts` and `e2e/repertoire.spec.ts` | Bun and Playwright |
| US5.5 | `e2e/layout.spec.ts` | Playwright at 390 by 844, a fixture position with a 12-move main line and the longest note |

`src/server/explorer.server.test.ts` covers `explorer.*` with a fake explorer that answers 200 and 429. `outcome.covers-own-games` is a test on the fixture Player's 300 Games; `outcome.explorer-polite` is a Prometheus counter of explorer responses by status.

## Complexity Tracking

| Choice | Why needed | Simpler alternative rejected because |
|---|---|---|
| Base tree plus edit log instead of one mutable tree | Edits must survive rebuilds and work offline | A mutable tree needs merge rules between the builder, devices and the server |
| On-device engine for the "good move" note | The note is shown offline for any move | Evaluating every legal move of every Repertoire position on the server costs about 1.4 CPU-hours per Player |
