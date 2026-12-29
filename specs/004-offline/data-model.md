# Data model: Offline training

## Server additions

| Object | Shape | Notes |
|---|---|---|
| `change_seq` | Postgres sequence | One counter for every synced row. |
| `seq` column | `bigint not null default nextval('change_seq')`, set again by trigger on an update that changes a column the device uses | On `drill`, `player_game`, `repertoire_base`, `weakness_week`, `linked_account`, `log_entry`, `app_setting`. |
| `tx` column | `xid8 not null default pg_current_xact_id()`, set with `seq` | The writing transaction; the pull cursor is a transaction watermark over it. |
| `sync_tombstone` | `(player_id, table_name, key, seq, tx)` | Rows that left a Player; removed with the account. |
| `log_entry` (from 001) | adds `v` (format version) | `id` primary key gives merge by ID. |

## Device store

Described in plan.md "Device store". Upgrades are additive and keyed by `meta.schemaVersion`; `src/client/store/fixtures.ts` holds one database per past version for the upgrade test.

## Log entry states on the device

```text
appendLog ──durable commit──► stored, unsent ──push 200 with id──► sent
                                    │ 401                │ 400 names it
                                    ▼                    ▼
                         held until the same      rejected, counted apart;
                         Player signs in          the rest of the batch is sent
```

Entries from other devices arrive by pull and are stored as sent.

## Derived on both sides

| Value | Function | From |
|---|---|---|
| Next date and due state | `replay` (002) | the Drill's Answers |
| Today's Session | `buildSession` (002) | Drills, Answers, Focus, reserve |
| Effective Repertoire | `applyEdits` (003) | base tree, edit entries |
| Current settings | latest per key by `(madeAt, id)` | setting entries |
| Ready Offline | `readiness` | meta, reserve counts, worker state |
