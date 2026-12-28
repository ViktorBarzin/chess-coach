# Research: Offline training

## R1. Replica and log

- **Decision**: full IndexedDB replica per Player, append-only log merged by device-made ID, dates replayed (ADR 0002).
- **Rationale**: the tasks app runs offline-first from a full IndexedDB replica with idempotent replay by client-made IDs (tasks ADR 0001); the health app lost sets because it showed "Synced" before the data was on disk (ADR 0002).

## R2. Durable writes

- **Decision**: IndexedDB transactions with `durability: "strict"`, UI confirms on `tx.done`.
- **Rationale**: the default `relaxed` durability may report success before the data reaches disk in some browsers; `strict` asks the browser to flush first.

## R3. App shell

- **Decision**: `vite-plugin-pwa` injectManifest with a hand-written worker and SPA shell mode, run only in the client build.
- **Rationale**: tasks found the generated worker's navigation fallback did not cold-start a never-visited deep link offline, and that the plugin must run in the client build only or it truncates the worker (tasks `vite.config.ts`). An app-shell worker that answers every navigation can lock a PWA out of sign-in, so sign-in opens in a popup (tasks ADR 0003, 0004; stack-and-auth.md section 3).

## R4. iOS limits

- **Decision**: Ready Offline requires the home-screen app on iOS.
- **Rationale**: iOS suspends web apps about 3 s after they leave the screen and has no Background Sync (engine-analysis.md section 1), so sync runs only while the app is open; Safari can clear storage of sites not used for some days, while home-screen apps keep theirs.

## R5. Clocks

- **Decision**: order by the device's `madeAt`, then ID.
- **Rationale**: any total order known to both sides gives equal dates; the device clock is the only time an offline Answer has. A wrong clock gives the same odd date everywhere, which is the property that matters.
