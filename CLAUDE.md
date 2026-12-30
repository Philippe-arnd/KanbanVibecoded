# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Development
npm run dev          # Run full stack (server + client concurrently)
npm run dev:client   # Vite dev server only (port 5173)
npm run start:server # Express server only (port 3000)
npm run sandbox      # Whole app in memory with fake data and tokens (scripts/sandbox.js): no Docker, no .env

# Build & Quality
npm run build        # Vite production build
npm run lint         # ESLint
npm run format       # Prettier

# Database
npm run db:generate  # After editing schema.js: writes the next migration in server/drizzle (commit it)
npm run docs:generate # After changing the API or the board file: OpenAPI, client, llms.txt
npm run db:migrate   # Apply migrations + re-encrypt old tasks (what the container runs at boot)
npm run db:push      # Throwaway local databases only: never in prod

# Testing
npm test                                          # Run all Vitest tests
npm run test:coverage                             # Run tests with coverage report
npx vitest run server/tests/api.test.js           # Run a single test file
npx vitest run --project client                   # Client tests only (jsdom; root vitest.config.js)
node --test server/tests/test-rls.js              # Run RLS tests (node:test, NOT vitest)
```

**Local Docker dev** (recommended for full-stack testing; production does not use compose, see Deployment):

```bash
docker-compose up -d --build
# Use http://localhost:3000 (not 5173) when testing via Docker
```

## Architecture

### Monorepo Layout

- `client/` — React 19 + Vite + Tailwind CSS 4 frontend
- `server/` — Node.js + Express 5 backend
- `scripts/` — Utility scripts (seeding, encryption helpers)

### Database: Dual-Connection Pattern

The most important architectural detail is the **dual-connection pattern** in `server/db/index.js`:

- **`db`** — Standard connection with RLS enforced. Used for all task operations.
- **`adminDb`** — Admin/superuser connection. Used only for migrations and applying RLS policies. Driven by `ADMIN_DATABASE_URL`.

RLS isolation is implemented via a **`withRLS(userId, callback)`** helper that wraps queries in a transaction and sets `app.current_user_id` as a PostgreSQL config variable. All task queries must go through this helper. RLS policies live in `server/db/apply-rls.sql`.

### Authentication

Better Auth (`server/auth.js`) with Drizzle adapter. Email verification and password reset use Nodemailer (SMTP). The auth schema tables (`user`, `session`, `account`, `verification`) are defined in `server/db/schema.js` alongside the `tasks` table.

- **A new password signs out the other devices**, whether changed (hook in `server/auth.js`) or reset (`revokeSessionsOnPasswordReset`): two separate settings in better-auth, tested in `password.test.js`.
- **Deleting an account** (`server/account-deletion.js`): better-auth's `deleteUser`, password always required. Every table that references `user` in `schema.js` is emptied for that person in one transaction. **A new user-owned table must declare `.references(() => user.id)`**, or it is missed.
- `server/accounts.js` makes a verified account without email (sandbox, seed, `scripts/create-user.js`).

### Task Encryption

Tasks are encrypted **at rest, on the server** (`server/crypto.js`): titles and subtask titles are stored as `v1:` + AES-256-GCM, with one key per user derived (HKDF) from `TASKS_ENCRYPTION_KEY`. The routes encrypt on write (`encryptTaskFields`) and decrypt on read (`decryptTask`); the browser sends and receives plain text over HTTPS and never sees a key. This protects a leaked database or backup, not a compromised server.

- **Never lose `TASKS_ENCRYPTION_KEY`**: without it every task is unreadable. It is in Coolify; keep a copy elsewhere. Rotating it needs a re-encryption script (not written yet).
- The server refuses to start in production without it. In dev, without it, tasks are stored in clear (warning at start).
- Before v1 (#203, 2026-12-19) the browser encrypted with crypto-js and a key baked into the public bundle. Every task was re-encrypted at that deploy and the legacy code, key and backup table are gone (migration 0001). `server/db/encrypt-tasks.js` stays as a boot-time safety net: it encrypts any row still in clear (backup in `tasks_backup_pre_v1` first).
- A row that does not decrypt is returned as `(unreadable task)` (and reported to OpenLens) rather than failing the board.

### Versioned API (`/api/v1`)

- `server/v1/operations.js` is the list of operations. The router (`index.js`), `docs/openapi.json` and the typed client `client/src/lib/kanban-api.js` are all made from it. **After any change: `npm run docs:generate`** (a test fails otherwise).
- `server/v1/schemas.js`: Zod shapes, for validation and docs. `server/tasks-service.js`: what the operations do, shared with other channels. Throw `ApiError(status, code, message)`; the answer is `{ error: { code, message } }`.
- **Changes within v1 are additive only** (rule in `docs/api.md`). CI job `api-contract` compares `docs/openapi.json` with the base branch (`scripts/check-api-compat.js`).
- The web app has no private route: what it needs goes in v1. The unversioned `/api/tasks` routes only serve bundles loaded before the move.
- The router is mounted before the global body parser: each route sets its own limit, after the caller is known.
- `docs/api.md` is the guide for people and language models, copied to `/llms.txt`.
- **Tokens** (`@better-auth/api-key`): `Authorization: Bearer`, on `/api/v1` only. Never set `enableSessionForAPIKeys`. `access` of an operation is `read`, `write` or `session` (refused to tokens).
- **CORS**: `/api/v1` answers any origin with `*` and without credentials; the known origins keep credentials. Never combine the two.
- Tasks are identified by `uid` (UUID, unique per user), called `id` outside. The `bigserial` id is internal: it collides across instances.
- `updatedAt` is bumped by drizzle (`$onUpdate`); `deletedAt` set means trash, so **every query on tasks filters `deletedAt`**. `server/maintenance.js` purges the trash (30 days) and the activity log (90 days). The log never holds a title.
- In drizzle, `and()` skips `undefined` but not `false`.

### MCP and connected applications

- `server/mcp.js`: tools on `/mcp`, stateless. `server/board-view.js` + `board-view.html`: the page behind `show_board` (MCP Apps), one document with the official library inlined, acting only through the same tools. Titles are set as text, never as HTML.
- `/mcp` accepts personal tokens (`kbn_…`) and OAuth accesses. `server/oauth-config.js` holds the better-auth plugins (`jwt`, `mcp`, `cimd`), `server/oauth.js` the check and the connections. Clients are identified by their metadata document: **no dynamic registration**. Access tokens are signed and live an hour, so the consent row is read on every request: deleting it revokes at once.
- The `oauth_*` tables are the plugin's (fields in `@better-auth/oauth-provider`): compare them when updating better-auth. A field it adds and we miss breaks the connection.
- OAuth needs `https` (or localhost). Elsewhere it is off and tokens still work.
- `/connect` is the consent page. Its query is signed by the server: pass it back whole.

### Board file (export and import)

- `server/board-file.js`: Zod schema, builder, parser; `docs/board-file.schema.json` is generated. **A newer app always reads older versions.** An import skips the tasks already there, in one transaction.

### Integration tests

- `server/tests/helpers/instance.js` starts the real app and sign-in on an in-memory Postgres (PGlite), no Docker. One superuser role: RLS itself is tested by `test-rls.js` only. A new table under RLS goes there too.

### Frontend State

- `client/src/hooks/useTasks.js` — All task CRUD, drag-drop reordering, and API calls. Callbacks are stable (`useCallback` + a ref to the latest tasks) so the memoized columns and cards do not re-render. A failed write calls `onError` (a toast) and reloads the board from the server. Details-modal edits are debounced (600 ms) and flushed on close and `pagehide`. Deletions (one task, or "Clean") are sent after a 5 s undo delay as one `DELETE /api/v1/tasks`; the toast's Undo cancels them. Changes made elsewhere come in through `/api/v1/sync` on focus and every minute; the refresh gives up when a local change has not reached the server, or while a task is open. Tested in `useTasks.test.jsx`. At opening, each page of a large board shows as it arrives; what the user did meanwhile wins over the pages that follow.
- `client/src/hooks/useInSteps.js` — A column draws its first cards at once and the others right after.
- `client/src/utils/positions.js` — Where a dropped task goes on screen, at once. The server computes the real position from the neighbour (`moveTask` in `server/tasks-service.js`). Pure, tested in `positions.test.js`.
- `client/src/hooks/useAuth.js` — Auth state
- `client/src/components/Dialog.jsx` — The window (and `Button`) used by the settings dialogs
- `client/src/KanbanApp.jsx` — The board page: wires the hooks, columns and drag-drop. UI pieces live in `client/src/components/` (`BoardHeader`, `SettingsMenu`, `KanbanColumn`, `TaskCard`, `TaskDetailsModal`, `Toaster` + `toast-context`, `RetroAssistant`).
- `client/src/main.jsx` — reloads the page (at most once a minute) on `vite:preloadError`: a tab opened before a deploy asks for lazy chunks that no longer exist.
- `client/src/components/UpdateBanner.jsx` — Offers to reload when a new client is online: compares the page's hashed entry script with the one in the current `index.html` when the app comes back to the front (once a minute at most) and every 30 min. Never reloads by itself, hidden while a text field is focused or filled (`index.css`), waits for the writes in flight (`utils/pendingWork.js`). Tested in `UpdateBanner.test.jsx`.
- `client/public/sw.js` — Service worker (production builds only): offline app shell, cache-first `/assets/*`, never touches `/api/*`. Bump its `VERSION` to drop the caches.
- Icon-only buttons carry a static `aria-label` (also what OpenLens reports for clicks): never put user data in it.
- Columns are time-based: Today, Tomorrow, This Week, This Month, Later

## Key Environment Variables

| Variable                         | Purpose                                                      |
| -------------------------------- | ------------------------------------------------------------ |
| `DATABASE_URL`                   | Standard user DB connection (RLS enforced)                   |
| `ADMIN_DATABASE_URL`             | Admin DB connection (migrations, RLS setup)                  |
| `BETTER_AUTH_SECRET`             | Auth secret                                                  |
| `BETTER_AUTH_URL`                | App URL (affects cookie domain)                              |
| `TASKS_ENCRYPTION_KEY`           | Task encryption at rest (32 bytes, base64)                   |
| `SMTP_*`                         | Email delivery (Nodemailer)                                  |
| `FIRST_USER_EMAIL` / `_PASSWORD` | First account, made at start (was `TEST_USER_*`, still read) |
| `SERVER_PORT`, else `PORT`       | Port of the server (3000)                                    |

## Deployment

The README and `docs/` stay generic: any Docker host. What follows is the maintainer's own instance, on Coolify.

- **Production is a Dockerfile app, not docker-compose** (since 2026-12-19): Coolify builds `Dockerfile`, waits for `/api/health` on the new container, switches Traefik to it, then stops the old one (rolling update, zero downtime). Every merge to `main` deploys this way. `docker-compose.yml` is for local dev and the CI compose job only; Coolify does no rolling updates for compose apps.
- **The database is a standalone Coolify Postgres** (`kanban-postgres-19`, Postgres 19 since 2026-12-19, internal only) with daily backups (03:17 UTC, kept locally and on the Scaleway S3 bucket). `DATABASE_URL` uses the `kanban_app` role (no superuser, no BYPASSRLS, so RLS applies); `ADMIN_DATABASE_URL` uses `postgres` (migrations, RLS policies, seed). `/api/health` runs `SELECT 1` through the app's own pool (503 on failure, skipped under `NODE_ENV=test`), so a container with a broken `DATABASE_URL` never passes the rolling update. At boot `apply-rls.js` grants DML on `public` to the `DATABASE_URL` role and warns if that role bypasses RLS. The Postgres major is pinned to the same version in `docker-compose.yml` (dev) and in Coolify (prod); Renovate never bumps it (`renovate.json`): upgrade both together by hand, with a dump/restore. How 17 → 19 was done (2026-12-19): create a new Coolify Postgres with the new image and the same `postgres` password, create `kanban_app` with the `DATABASE_URL` password, take a fresh backup of the old database and import it (Import backup, server path), compare row counts, point `DATABASE_URL` / `ADMIN_DATABASE_URL` at the new host and redeploy (rolling), add the backup schedule, stop the old database (kept a few days, then deleted).
- **Backups are tested** with `scripts/restore-test.sh` (`docs/restore.md`): throwaway database, counts only. CI runs it on fake data; real dumps and keys never go to GitHub Actions.
- **Restoring a backup** (tested 2026-12-19 from the S3 copy into a fresh Postgres 17, every task decrypted; same procedure for the 19 migration): roles are not in the dump, so create the app role first (`CREATE ROLE kanban_app LOGIN PASSWORD '…'`, the password of `DATABASE_URL`), then use Coolify's Import backup on the database (S3 path = the backup's server path, `/data/coolify/backups/databases/…/pg-dump-kanban_prod-….dmp`). Without the role, pg_restore stops on the schema grants. Tasks only decrypt with the same `TASKS_ENCRYPTION_KEY`.
- **Migrations must stay backward-compatible (expand/contract)**: during a rolling update the old container still serves traffic on the migrated schema for a few seconds. Add columns/tables (nullable or with a default) in one release and start using them; drop or rename only in a later release, once no running code reads them. Never rename or drop a column in the same change that stops using it.
- **Self-hosting** (`docs/self-hosting.md`): `scripts/setup.sh` writes `.env`, `docker-compose.selfhost.yml` opens the port on 127.0.0.1, `docker-compose.image.yml` runs the published image (used when there is no `Dockerfile` beside it), `docker-compose.caddy.yml` adds HTTPS (`--with-https`). `scripts/bundle.sh` packs these files; a release attaches the archive and publishes `ghcr.io/philippe-arnd/kanbanvibecoded` (amd64, arm64, no analytics: `publish-image.yml`, which can be run again by hand for a tag). A change of the Compose files must be said in the release notes. The CI job `self-host` (`.github/scripts/self-host.sh`) follows the guide and the restore guide step by step: change them together. No domain, sender or account of ours as a default.
- **Never add host port mappings** to `docker-compose.yml`: they go in `docker-compose.selfhost.yml` or a local `docker-compose.override.yml`.
- `apply-rls.js` creates the `DATABASE_URL` role when it is missing (first start, restored dump). When the admin role cannot bypass RLS (managed Postgres), it lifts `FORCE` so that the owner sees every row; `encrypt-tasks.js` refuses to start if it still cannot. Tested in `test-encrypt-tasks.js`.
- All FQDNs must use `https://` — Better Auth requires HTTPS for secure session cookies in production.
- Express is configured with `app.set('trust proxy', 1)` (one hop: Traefik) to correctly detect HTTPS behind Coolify's reverse proxy.
- Docker entrypoint runs: settings check (`server/config-check.js`: a new required variable goes there) → migrations (`migrate.js`) → apply RLS and app-role grants → encrypt any task still in clear (`encrypt-tasks.js`) → seed user → start server (`exec`, so Node gets SIGTERM). On SIGTERM the server keeps serving for `SHUTDOWN_DRAIN_MS` (10 s) with `Connection: close` (`/api/health` stays 200: Traefik ignores it and uptime probes would count a 503 as downtime), because Traefik routes to the old container until Docker reports it dead; then it waits for the requests in flight (≤ 8 s), flushes OpenLens (≤ 2 s) and exits (`server/lifecycle.js`). The listener stays open until the process exits: closing it earlier refuses requests Traefik still sends (502). `SHUTDOWN_DRAIN_MS` is capped at 15 s and an invalid value falls back to 10 s; Coolify kills the container 30 s after SIGTERM (compose: `stop_grace_period: 30s`). `keepAliveTimeout` is 95 s, above Traefik's 90 s idle timeout, so Traefik never reuses a socket Node just closed. The first account is skipped when `FIRST_USER_EMAIL` / `FIRST_USER_PASSWORD` are unset (no default credentials).
- Coolify's health check host is `127.0.0.1`, not `localhost`: the image has only BusyBox wget, which resolves `localhost` to `::1` while the server listens on IPv4 (a deploy failed on it, 2026-12-19).
- The image sets `NODE_ENV=production`: better-auth's rate limiting is on, CORS no longer accepts the Vite dev origins, and HSTS is sent.

## Security model (server)

- **Tasks API input**: `server/v1/schemas.js` for v1. On the old routes, `server/validation.js` whitelists the writable fields (`title`, `columnId`, `type`, `completed`, `position`, `subtasks`) and bounds their type and size; `id`, `userId` and `createdAt` are never taken from the body. Add a new column there or the API drops it.
- **Headers**: `server/index.js` sends a CSP (`'self'` plus the OpenLens origin), `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`. Any new external script, API, font or image host must be added to the CSP, or the browser blocks it silently.
- **CORS** (except `/api/v1`, see above): the app is same-origin; only `BETTER_AUTH_URL` (and the Vite dev origins outside production) get CORS headers. Never echo an arbitrary origin on this credentialed API.
- **Sessions**: better-auth's `cookieCache` (5 min) spares a DB round trip per API call; a session revoked on another device stays valid here up to 5 minutes.

## Coding Conventions

- **JavaScript only** — no TypeScript. All files are `.js` or `.jsx`.
- **ESM throughout** — `import`/`export` in all files.
- **Prettier**: no semicolons, single quotes, 2-space tabs, trailing commas (es5), 100-char line width.
- **UI style**: Neo-brutalism — thick borders, hard shadows. Preserve this aesthetic.
- **Schema changes go through versioned migrations**: edit `server/db/schema.js`, run `npm run db:generate`, review and commit the SQL in `server/drizzle/`. The container applies them at boot (`server/db/migrate.js`). Never edit an applied migration. `0000_baseline` is the schema as of 2026-12; databases created earlier by `drizzle-kit push` have it recorded as applied, not run. Every migration after it must be replayable (`IF NOT EXISTS`, `EXCEPTION WHEN duplicate_object`): `db:generate` does not write that, add it by hand (`migrations.test.js` checks).

## CI/CD

7 GitHub Actions workflows are active on `main`. See `.github/workflows/workflow.md` for full architecture docs.

**Workflows:** see `.github/workflows/workflow.md`. Shared jobs come from [`Philippe-arnd/reusable-workflow-vibecoded`](https://github.com/Philippe-arnd/reusable-workflow-vibecoded) at `@v1`.

- `ci.yml` — every PR check, ending with the `gate` job
- `scripts/browser-check.js` (job **Browser check**) — goes through the built app in Chromium with the production security headers and checks each step on the server. A label or button it uses changed? Change it there too. It also runs an accessibility check (axe, WCAG 2.1 AA) on each screen: name icon-only buttons with `aria-label`, keep text at 4.5:1
- `auto-merge.yml` — squash-merges once `gate` passed; a new CI job goes in `gate.needs`
- `release.yml` — Inline manual release: generates tag `YYYY.MM.DD` (or `YYYY.MM.DD-X`), changelog, and GitHub release

**Key gotchas:**

- `BETTER_AUTH_SECRET` must be ≥32 chars — shorter values crash the auth module at import time
- Renovate runs npm `<12` (`constraints` in `renovate.json`): npm 12 refuses registry tarballs with `bundleDependencies` (`@tailwindcss/oxide-wasm32-wasi`) in `--package-lock-only`, so every Tailwind lockfile update failed with `EALLOWREMOTE` (npm/cli#9800). Remove the constraint once npm/cli#9819 ships; never work around it with `allow-remote=all`.
- `.trivyignore` is empty on purpose (2026-12-19): add an entry only for a finding checked to be unexploitable, with the reason.
- `test-rls.js` uses `node:test` — run with `node --test`, never vitest
- Gitleaks uses RE2: no negative lookaheads (`(?!...)`) — use path allowlists instead
- PR Validation runs `drizzle-kit push --force` then `migrate.js` (the baseline path prod takes); Docker Validation boots on a fresh database (the plain path). `test-encrypt-tasks.js` runs with `test-rls.js` (`node --test --test-concurrency=1`): the re-encryption script touches every row
- `workflow_run` trigger only fires from workflows on the default branch (bootstrap limitation)
- Docker: use `-p 3000` (no fixed host port), get dynamic port with `docker port <container> 3000 | cut -d: -f2`
- Docker validation runs Trivy (CRITICAL/HIGH CVEs) + SBOM by default — results go to GitHub Security tab as SARIF; `trivy-fail-on-finding: false` so it reports without blocking
- `format()` in GHA outputs literal `\n` — NOT real newlines. For multi-line markdown in `body: |` blocks, put each row on its own YAML line with a separate `${{ }}` expression
- Reusable workflow jobs appear in GitHub checks as `"<job id or name> / Job Name"`: auto-merge only reads `gate`, but a branch ruleset naming individual checks must follow renames

**Required check for auto-merge:** `gate`

## Commit Message Format

```
Short descriptive summary

- Bullet point 1: What/Why.
- Bullet point 2: Implementation detail.
- Bullet point 3: Verification step.
```

## Product analytics (OpenLens)

The client reports usage to OpenLens (`client/src/openlens.js`, https://openlens.philapps.com), **anonymously for everyone** (#242): cookieless mode, no session recording, no `identify`, and no user id on server errors. `client/src/Privacy.jsx` tells users exactly that: any change to what is collected, stored or kept changes that page in the same commit. The whole app is under `data-openlens-mask`, so no task text leaves the browser, and input values are never captured. Clicks also send the `title` / `aria-label` of the clicked element even under `data-openlens-mask`: keep these attributes static ("Delete task"), never user data. If one must carry user data, put `data-openlens-mask="all"` on that element.

- When you add, rename or remove a user-facing feature, update `openlens.features.yaml` (entry points, success event) in the same change, and add `data-feature="<key>"` to its main control. Then run `openlens-cli features lint --src client/src`.
- Releases: `.github/workflows/openlens-release.yml` records each push to main in OpenLens (release = first 7 chars of the commit, as the SDKs send it). Do not remove it. After each deploy, read `release_report` through the OpenLens MCP server: it gives numbers, no verdict (since OpenLens 0.20). Say what they mean with `record_finding`; when the release made something clearly worse, fix the cause or roll back, say so in the change that follows, and do not ship further features on top of it.
- Flags: remove those the MCP tool `stale_flags` reports in `ready_to_remove`, both in OpenLens (`openlens-cli flags delete <key>`) and the `isEnabled` branch in the code (keep the path users now get when it is on for everyone, drop it when off).
- `openlens-cli verify` lists the release layers that are active; keep them all active.
- Never send account ids, names, emails or content to OpenLens: event names and counts only. An error message can hold them too: `server/openlens.js` strips the parameters of failed queries.
- Build-time config: `VITE_OPENLENS_HOST` and `VITE_OPENLENS_KEY` (a public capture key). Without them the SDK is not loaded.
- Source maps: Vite builds them `hidden` (no `sourceMappingURL`); the Dockerfile moves them to `./sourcemaps` (never served) with `RELEASE`, and the server uploads them at start (`uploadSourcemaps`) when `OPENLENS_SOURCEMAP_TOKEN` (OpenLens API token, write scope) is set in Coolify. Never serve the maps.
- Server side (`server/openlens.js`, SDK `@openlens-obs/node` from npm): route stats, runtime health and server errors. `OPENLENS_HOST` / `OPENLENS_KEY` at runtime, defaulting to the `VITE_` values; off under tests. A route that catches its own error and answers 500 must call `lensCapture(e, req)`. Release = first 7 chars of `SOURCE_COMMIT`, as in the browser. To update the SDK, bump `@openlens-obs/node` (Renovate does it).
