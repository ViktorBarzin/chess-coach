# Stack and auth facts for a public chess-coach app

Researched 2026-12-28, read-only. Sources: `~/code/app-stack` (docs/stack.md), `~/code/app-template` (commit 7909be6), `~/code/cloud` (commit 3dc05b5), `~/code/infra`, `homelab how`, `homelab services`, `homelab memory recall`. Labels: **verified** (read in code or probed live), **doc** (stated in a doc), **inferred**.

## Summary

| Question | Answer |
|---|---|
| Can a stranger self-sign-up today? | Yes on the infra path: `tanstack_app` with `signup_mode = "open"` (live example: `jobs`). Not on Cloud today. |
| Social login | Google, GitHub, Facebook sources exist in Authentik; on an app path they skip the invite code and show a Turnstile captcha. |
| Background jobs | pg-boss worker plus CronJobs from the app image. Template ships none yet. |
| Python worker beside Bun | Accepted on the infra path: `reels`, `real-estate-crawler`. Not possible on Cloud today. |
| PWA | Template has none. `tasks` and `wealth` carry their own. |
| Hosting fit for heavy CPU worker | Infra path today. Cloud's default Budget is 2 CPU total and its largest built Size is 1 CPU. |

## 1. Auth options for a public app

**A. Per-app open sign-up through Authentik (live, no new infra).**
- `modules/kubernetes/tanstack_app` takes `signup_mode = "request" | "open"` (`modules/kubernetes/tanstack_app/variables.tf:345`). It calls `modules/authentik/app_signup` (`modules/kubernetes/tanstack_app/authentik.tf:123`).
- `open`: a new person who arrives from the app's authorize request skips the invite-code prompt, passes a Turnstile captcha, and joins `<App> Users` at once (`infra/docs/architecture/authentication.md`, "Per-app sign-up paths"; `stacks/authentik/app-signup.tf`).
- Live users of `open`: `stacks/jobs/main.tf:102`. `request` mode: tasks, basket, wrongmove, tv, cloud console.
- Sign-up methods on that path: Google, GitHub, Facebook (`email_link` matching, one account per email), or email plus passkey with no social account (`stacks/authentik/signup-passkey.tf`). No passwords (`authentik-state.md`, "Invited users sign up via social login or passkey").
- An app may render its own choice page and deep-link to `/if/flow/sign-in-with-{google,github,facebook}/?next=` or `/if/flow/signup-passkey/?next=` (`authentication.md`, "An app's own choice page", 2026-11-29; tv does this). Probe 2026-12-28: both flow URLs answer 200 (**verified**, page shell only).
- Limits (doc): iOS 16.3 and older cannot render the captcha, so they cannot use an app path. People who already have a homelab account outside the app's groups get Authentik's access-denied page unless the app sets `existing_account_state_prefix` (tv does).
- Turnstile keys come from `stacks/turnstile-gate` (`site-gate`).

**B. Authentik generic open enrollment (not set up).** `default-enrollment-flow` is "password-based, unused"; every other enrollment path needs an invite code (`.claude/reference/authentik-state.md:183-224`). Option A replaces it.

**C. Guest invites via `cloud-inviter` (live, Cloud private Apps only).** `cloud invite <project> <app> <email>` mints a single-use 7-day code into group "Cloud App Guests", at most 20 a day per owner (`cloud/README.md`, "Guest invites"; `infra/docs/architecture/authentication.md`, "Cloud guest invite codes"). This is per-email invitation, so it does not fit strangers.

**D. Cloud public App sign-in (live, but no stranger sign-up).** A public App passes anonymous visitors; sign-in goes through the shared `cloud-apps` client, whose policy admits only active accounts with a vouched email (`authentik-state.md:138`). A stranger has no way to make that account without an invite (**inferred** from A and C: the app path needs an app registered with `app_signup`, which Cloud Apps are not). Cloud spec `specs/002-app-sign-in/spec.md` (Status: Draft) adds `signUp: invite | request | open` per App with its own Authentik client (decision D32 in `cloud/docs/build/full-migration/decisions.md`). `src/lib/project-file.ts` has no `signUp` key yet (**verified**).

**E. App-local auth (new code, against the template).** `@viktorbarzin/auth` disables Better Auth email and password and registers only Authentik (memory #22065, app-kit ADR-0001). Precedent outside the stack: TripIt owns local passkey accounts (memory #10256, tripit ADR-0028). Using it would fork from the shared auth package.

## 2. Background jobs and a Python worker

- Stack: "pg-boss workers and Kubernetes CronJobs, bundled into the app image" (`app-stack/docs/stack.md`, Components table). Entrypoints are `src/entrypoints/<name>.ts`, built into `entrypoints/<name>.js` (stack.md, "Workers and cron jobs on Cloud").
- Template: `src/entrypoints/` holds only `migrate.ts`; no pg-boss dependency (**verified**). Apps using pg-boss: `basket`, `jobs`, `wealth`, `tasks`, `alexa-assistant` (`package.json`, **verified**).
- Python beside Bun is an accepted pattern, with Python for "numeric and ML work" (stack.md, Components; memory #15686):
  - `infra/stacks/reels/main.tf:17-26`: TanStack app plus `reels-worker` (Python) Deployment. The worker claims jobs from the same database and reaches the page through the app's realtime `NOTIFY` channel. Requests 1 CPU and 1 GiB, limit 3 GiB memory, "no CPU limits on this cluster".
  - `real-estate-crawler`: tanstack_app plus Python workers (`cloud/docs/build/full-migration/why-not-cloud.md:34`).
  - `infra/docs/agents/new-app.md`, "Files": `stacks/reels` is the reference for a second Deployment that reuses the module's `<name>-db-creds` Secret.
- Connection budget: each web pod uses 5 connections (pool 4 plus 1 `LISTEN`); workers and CronJobs add theirs; the primary allows 400 and an app may set `connection_limit` (`new-app.md`, "Connection budget").
- `homelab how "background job queue for a web app"` returned nothing relevant (deploy and debug verbs only).

## 3. PWA support

- Template: none. `public/` holds only `favicon.ico`; no manifest, service worker or `vite-plugin-pwa` (**verified**).
- Prior art to copy:
  - `~/code/tasks`: `vite-plugin-pwa` in injectManifest mode, Workbox app-shell worker at `/service-worker.js`, offline cold start on deep links from an IndexedDB replica (`tasks/vite.config.ts`, `tasks/src/client/sw/service-worker.ts`, tasks ADR-0001).
  - `~/code/wealth`: its own `scripts/build-sw.ts` and an install e2e test.
  - `~/code/tv/web/public/manifest.webmanifest`.
- Known gotchas (memories #17771, #22266): an app-shell worker that answers every navigation can lock a PWA out of sign-in; iOS standalone apps can reopen a stale Authentik URL. Durable pattern: public app shell plus an in-app Sign in button and a `/api/auth/me` poll (tasks ADR-0004).

## 4. Hosting: infra stack vs Cloud

| | Infra path (`tanstack_app`) | Cloud (`cloud new`) |
|---|---|---|
| Who can ship | infra admins (`stack.md`, "Starting a new app") | any Cloud User, no infra steps |
| Stranger sign-up | `signup_mode = "open"` today | not until spec 002 ships |
| Python worker | own Deployment, own image (reels) | no: workers and crons run the App's own image (`from`), App schema has no Dockerfile or command key (`why-not-cloud.md` gap 8). Spec 003 (Draft) and D25 add it. |
| CPU | requests set per Deployment, no CPU limits on the cluster | Sizes: nano 250m/256 MiB, small 500m/512 MiB, medium 1000m/1024 MiB (`cloud/drizzle/0003_seed_sizes.sql`); `large` 2000m in spec 005 (Draft). Namespace ResourceQuota on `limits.cpu` (`cloud/modules/project/main.tf:155`). |
| Quota | cluster capacity; Postgres connection budget | default Budget 3 Projects, 2000m CPU, 4096 MiB, 20 GiB disk, 300 build minutes a month (`cloud/src/app.config.ts:62`). Operators have no limit per D19 (spec 007, Draft). |
| Postgres | shared CNPG, own database, 5 connections a pod | nano 5, small 10, medium 20 connections; Cloud-wide ceiling 68 (`app.config.ts`) |
| Edge | Traefik, Cloudflare tunnel | public-App Traefik rate limit 10 req/s, burst 50 (`decisions.md`, D24); 125 s to first byte, 100 MiB body (stack.md) |
| Disk | NFS volumes | none persistent; Buckets for files |

- Direction: D29 says Cloud becomes "the one way" and the `tanstack_app` path closes after the last app leaves it (`decisions.md:23`). Today the specs that would make a public, CPU-heavy app fit Cloud (002 sign-in, 003 worker Dockerfile, 005 `large`, 007 Operator Budget) are all Draft.
- Precedent: bite-to-watch left Cloud for the infra path because of the small Budget and no second Dockerfile (`why-not-cloud.md:19`).
- **Inferred fit:** a public app with stranger sign-up and a Python or engine worker fits the infra path today, and would fit Cloud once specs 002 and 003 ship. A Stockfish worker written in TypeScript (native binary run from the App's image) would avoid the Dockerfile gap but still hits the 2 CPU Budget.
- No chess or Stockfish service runs in the cluster (`homelab services --search chess`, grep of `infra/stacks`: none).

## homelab how output

- `homelab how "public web app where anyone on the internet can sign up"`: no matching verb. It returned netsec queries, `homelab browser ... --as <user>` (impersonated testing) and `homelab deploy tv`. The real answer lives in the docs cited in section 1.
- `homelab how "background job queue for a web app"`: no matching verb (`homelab deploy tv`, `homelab k8s debug`, `homelab browser --as`).
- `homelab services`: 144 services; relevant ones are `authentik.viktorbarzin.me`, `cloud.viktorbarzin.me` ("Projects for invited Users: Apps and Postgres"), `jobs.viktorbarzin.me` (open sign-up example).
