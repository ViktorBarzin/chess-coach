# Implementation Plan: Offline training

**Branch**: none, `main` | **Date**: 2026-12-28 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/004-offline/spec.md`

## Summary

The device keeps a full replica of the Player's data in IndexedDB and renders every page from it, online or not, as the tasks app does (tasks ADR 0001). Everything the Player does is a log entry (Answer, Repertoire edit, setting) written to IndexedDB with a durable commit before the UI says saved. A small sync engine sends unsent entries to `POST /api/sync/push`, where the server inserts them by ID and ignores repeats, and pulls everything newer than its cursor from `GET /api/sync/pull`, including entries from the Player's other devices. Next dates, Sessions and the effective Repertoire are worked out from that data by the `src/domain/` functions of plans 001 to 003, so the device and the server cannot disagree.

## Technical Context

**Language/Version**: TypeScript 6; browser code built by Vite; service worker in TypeScript

**Primary Dependencies**: `idb` (IndexedDB), `vite-plugin-pwa` in injectManifest mode with `workbox-precaching` and `workbox-routing` (as `~/code/tasks`), Web Locks API, BroadcastChannel, `zod` at the sync boundary

**Storage**: IndexedDB on the device, one database per Player; Postgres tables of 001 to 003 plus a `change_seq` sequence and `sync_tombstone`

**Testing**: `bun test` for the sync engine against an in-memory store and a fake transport (property runs); Playwright Chromium with service workers and `context.setOffline(true)`; one manual check on a real iPhone with `homelab ios shot` before go-live

**Target Platform**: installed PWA on iOS 16.4+ and Android Chrome; desktop browsers

**Project Type**: web application

**Performance Goals**: offline cold start to the Session in under 3 s; full mirror under 50 MB and within 5 minutes on a home connection

**Constraints**: no Answer shown as saved before a durable IndexedDB commit; no data request through the service worker cache

**Scale/Scope**: about 1,500 Drills, 300 Games, 1,200 reserve puzzles and a few thousand log entries per Player per year

## Constitution Check

Unfilled template; the gates of plan 001 apply. Pass. ADR 0002 is the governing decision and this plan implements it as written, plus logged settings (spec Assumptions).

## Design

### Device store (`src/client/store/`)

IndexedDB database `chess-coach-<player sub>`, so two Players on one device never mix:

| Store | Key | Holds |
|---|---|---|
| `log` | `id` | every log entry known to the device, own and other devices'; indexes `by_state` (`unsent`, `sent`, `rejected`) and `by_drill` |
| `drills`, `games`, `repertoire`, `weeks`, `accounts`, `app_settings` | the change key | one store per pulled table (`drill`, `player_game` bundle, `repertoire_base`, `weakness_week`, `linked_account`, `app_setting`), each row with its `seq` |
| `puzzles` | `id` | reserve puzzles with their candidate |
| `tombstones` | `table:key` | the seq that deleted a row, so a stale page cannot bring it back |
| `meta` | key | `deviceId`, `cursor`, `head`, `seenSeq`, `passXmin`, `after`, `lastSyncAt`, `schemaVersion`, `persisted`, the write stamp and the run-out reserve candidates |

Every write that the UI reports goes through `appendLog(entry)`: one `readwrite` transaction opened with `{durability: "strict"}`, resolved on `tx.done`; the "saved" tick renders only after that promise (`log.saved-after-disk`). The entry ID is a UUIDv7 made on the device, the device ID a random UUID kept in `meta` (`log.device-ids`). Nothing deletes from `log` except removing the whole database after an account deletion (`log.append-only`).

### Log entry (shared with the server)

```ts
type LogEntry = {
  id: string;            // UUIDv7, made on the device
  v: 1;                  // entry format version
  kind: "answer" | "repertoire_edit" | "setting";
  madeAt: string;        // device clock, ISO 8601 with offset
  deviceId: string;
  payload: AnswerPayload | RepertoireEdit | { key: string; value: unknown };
};
```

Ordering everywhere is `(madeAt, id)` (`replay.same-everywhere`, `edits.later-wins`). No table on either side stores a next date (`replay.no-stored-dates`).

### Sync protocol

```text
device                                        server
  │ POST /api/sync/push {entries[≤500]}  ───►  zod parse each entry
  │                                            INSERT log_entry ... ON CONFLICT (id) DO NOTHING
  │                                            side effects: drill row for first p: Answer,
  │                                              repertoire.build for edits, settings applied
  │  ◄─── 200 {stored: [ids]}                  publishInTx(player, invalidate ["sync"])
  │ mark those ids sent
  │ GET /api/sync/pull?cursor=c&limit=2000 ─►  rows with tx >= c from every synced table
  │                                              and sync_tombstone, in seq order
  │  ◄─── {changes, entries, cursor, head, more}
  │ apply in one transaction, cursor = cursor; repeat while more
```

- Server: one Postgres sequence `change_seq`. Every synced table (`drill`, `player_game`, `repertoire_base`, `weakness_week`, `linked_account`, `log_entry`, `app_setting`) has `seq bigint` and `tx xid8`, set by trigger on insert and on an update that changes a column the device uses. The pull cursor is not a seq: it is the `xmin` watermark of the pull's snapshot, so a row committed late under a lower seq is still sent (contracts/sync-api.md). A Game bundle is sent when its `player_game.seq` moves, which the `mistake_sync_touch_game` trigger bumps when Mistakes become ready, and the engine worker bumps in the same transaction that writes a Mistake's `combination` row (contract/README.md), so a restart of `derive` cannot miss or resend one; the bundle carries each Mistake's `combination`, `combination_step` and `combination_move_eval` rows as `MistakeDrillView.combination` (`mirror.combination`). That is about 70 move scores, about 1.5 KB, per Mistake, so about 1.5 MB for 1,000 Mistakes against `outcome.device-under-50mb`. The backlog of `queue.combination-backlog` resends each Game bundle once per Mistake that gets its checks; the pull is incremental, so that is at most a few hundred bundles over its hours. Rows that leave a Player (account change, removed Game) write `sync_tombstone(player_id, table, key, seq)` (`mirror.incremental`).
- Pull returns the Player's log entries from all devices, so other devices' Answers arrive (`log.all-devices`); the device stores them as `sent`.
- An entry for a Drill that was retired meanwhile is stored and has no effect (spec edge case).
- A push of an entry with `v` newer than the server knows answers 409; the device keeps it and asks for an app update.
- Triggers: app start, the `online` event, a realtime `invalidate ["sync"]` event, 2 s after each `appendLog`, and every 60 s while visible (`log.auto-send`). Only the tab holding the Web Lock `chess-coach-sync` syncs; others hear changes on a BroadcastChannel. The lock and triggers live in `src/client/sync/runtime.tsx`.
- A push answered 400 marks the refused entries rejected and sends the rest again; the sync status counts them apart from the waiting ones.
- A 401 pauses sync and shows "sign in to sync"; nothing is cleared (`safety.keep-unsent`). Sign-in runs in a popup (tasks ADR 0004), so the app keeps its state.

### Puzzle reserve

`POST /api/sync/puzzles {candidate, need, have}` returns `{puzzles, exhausted}`: up to `need` unseen puzzles chosen by 002's `pickPuzzles` on the server, excluding the IDs the device already holds. The device tops each of the six candidates up to 200 after each pull (`mirror.puzzle-reserve`); a candidate whose pool ran out at the Player's rating counts as full until the rating changes. Choosing a new Puzzle Drill offline takes from the reserve, so it works with no connection.

### Service worker and cold start

- `vite-plugin-pwa` injectManifest with a hand-written worker, as `~/code/tasks`: precache the app shell, JS, CSS, piece images and the Stockfish lite files (`mirror.engine`); every navigation answers with the precached shell; the app runs in SPA shell mode (`TSS_SHELL`), so any route starts offline (`offline.cold-start`).
- No API response is cached by the worker; data comes only from IndexedDB.
- A new worker waits until the next launch online, or until the Player taps Update now while the sync status asks for an update; IndexedDB upgrades are additive migrations keyed by `schemaVersion` and covered by a test that opens a database written by the previous release (`safety.version-upgrade`).
- The worker also shows the 002 reminder push.

### Ready Offline (`src/client/ready.ts`)

Ready when all hold: the worker is active and its precache complete; a pull pass has finished, none is paging (`meta.passXmin` unset), `meta.seenSeq >= meta.head`, and no realtime `["sync"]` event arrived since the last finished pass; every candidate has 200 reserve puzzles; `navigator.storage.persisted()` is true; on iPhone and iPad, `display-mode: standalone` (`ready.indicator`, `ready.ios-home-screen`, `mirror.lasting-storage`). The indicator lists each unmet item with progress. Pages that show server data print `lastSyncAt` (`offline.shows-last-sync`). Actions that need the server check `navigator.onLine` and a failed request, and say "needs a connection" (`offline.says-needs-connection`).

### Sign-out

Sign-out counts unsent entries; with any, it warns first (`safety.signout-warns`). The database stays until the same Player signs in again and syncs; a different Player gets their own database.

## Project Structure

### Documentation (this feature)

```text
specs/004-offline/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
└── contracts/
    └── sync-api.md
```

### Source Code (repository root)

```text
src/client/
├── store/            # idb schema, migrations, appendLog
├── replica/views.ts  # the page views over the replica, with the src/domain functions
├── sync/             # engine.ts (pure, injected store and transport), transport.ts, runtime.tsx (lock, triggers)
├── ready.ts, ready-offline.tsx, pwa.ts
└── sw/sw.ts, sw/precache.ts
src/routes/api/sync/  # push.ts, pull.ts, puzzles.ts
src/server/sync.server.ts
drizzle/              # change_seq, seq columns, triggers, sync_tombstone
vite.config.ts        # VitePWA injectManifest, client build only (tasks pattern)
```

**Structure Decision**: extends plan 001. The sync engine is a pure state machine with an injected store and transport, so the property tests run in Bun without a browser.

## Test strategy

Titles start with the scenario ID and the requirement ID.

| Scenarios | Test file | Layer |
|---|---|---|
| US1.1 | `e2e/offline-cold-start.spec.ts` | Playwright Chromium, service worker, offline reload |
| US1.2, US1.4, US1.5 | `e2e/offline-session.spec.ts` | Playwright, offline, every Drill kind and Focus rule |
| US1.6 | `e2e/offline-session.spec.ts` | Playwright, offline, real Stockfish lite, a fixture Mistake with a 3-move line and a second right move at move 2; asserts no request leaves the page |
| US1.3 | `e2e/offline-durable-answer.spec.ts` | Playwright: answer, close the context as soon as "saved" shows, reopen offline, Answer present |
| US2.1, US2.5 | `e2e/sync-reconnect.spec.ts` | Playwright, offline then online |
| US2.2 to US2.4, US2.6 | `src/client/sync/engine.test.ts` | Bun: named cases plus 1,000 seeded runs of two devices and a server over a transport that drops, repeats and reorders messages |
| US3.1 to US3.3 | `e2e/ready-offline.spec.ts` | Playwright |
| US3.4 | `src/server/sync.server.test.ts` | Bun, test database |

The seeded runs prove `outcome.no-lost-answers` and `outcome.same-dates`: after every run, the server and both devices hold the same entry set with no duplicates, and `replay` gives the same date per Drill on all three. `outcome.offline-open-3s` and `outcome.device-under-50mb` are measured in Playwright with a fixture Player of 300 Games, and once on a real iPhone before go-live.

## Complexity Tracking

| Choice | Why needed | Simpler alternative rejected because |
|---|---|---|
| Full replica on the device | `offline.full-training` covers every page | A Session pack leaves Repertoire and Progress unusable offline (ADR 0002) |
| One change sequence across tables | One cursor gives incremental pulls | Per-table timestamps miss rows written in the same millisecond and need one cursor per table |
| Settings in the log | A Focus override made offline must count | Online-only settings break `offline.full-training` |
