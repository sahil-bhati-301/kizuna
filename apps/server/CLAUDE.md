# server: rules for Claude

`apps/server` is the composition root: it reads config, builds the clock, ID generator, logger and pool, registers the `@kizuna/contracts` route table on Fastify and serves it (arch §8.2, §7.3). The worker entrypoint lives here too.

## Layout (`src/`)
- `config.ts`: Zod env schema, `parseConfig(env)` throws `ConfigError` (one line naming each variable, never its value). Variables: `DATABASE_URL`, `LOG_HASH_KEY` (required, 16+ chars), `PORT` (3001), `HOST`, `LOG_LEVEL`, `NODE_ENV`; auth (W06-1): `WEB_ORIGINS` (comma-separated origins, parsed to `string[]`, default `http://localhost:3000`), `TRUST_PROXY` (boolean, default false), `AUTH_DATABASE_URL` (`kizuna_auth`; falls back to `DATABASE_URL` outside production), `AUTH_SECRET` (32+ chars), `AUTH_BASE_URL` (public auth URL, default `<first origin>/api/auth`), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, `MAIL_FROM`. In production every auth variable and an explicit `WEB_ORIGINS` are required. `parseWorkerConfig(env)` (worker): `WORKER_DATABASE_URL` (required; logs in as `kizuna_worker`), `LOG_HASH_KEY`, `LOG_LEVEL`, `NODE_ENV`; never reads `DATABASE_URL`. `parseMigrateConfig(env)` (`--migrate-jobs`): `DATABASE_URL` only (the owner's URL there).
- `main.ts` (builds the auth pool, mailer and `createAuth`), `worker.ts`: the only files that read `process.env` (ESLint `no-restricted-properties` enforces it). `worker.ts` runs the event worker with the `handlers` list it declares (empty until W06); `worker.ts --migrate-jobs` is the owner's pg-boss install step.
- `compose.ts`: `startEventWorker({ pool, connectionString, logger, handlers, relayIntervalMs?, relayBatchSize?, pollingIntervalSeconds?, retry? })` returns `{ boss, relayOnce(), stop() }`. See Event worker below.
- `job-queue.ts`: `runtimeBossOptions(url)` and `installJobQueue(ownerUrl)`.
- `app.ts`: `buildApp(deps)` returns `{ app, registered }`. Routes come only from the contracts table via `fastify-type-provider-zod`; a table route without a handler in `routes.ts` `createHandlers` stops start-up. `assertRoutesMatchTable(registered, routes)` checks both directions (main calls it).
- `errors.ts`: `mapError` and the handlers. Kernel `ValidationError` 400, `ForbiddenError` 403, `NotFoundError` 404, `ConflictError` 409, `UnauthenticatedError` 401, `UnavailableError` 503, Zod validation 400 with `errors`, unknown 500 with a generic detail (logged, never leaked). All carry `requestId` and `application/problem+json`.
- `ctx.ts`: `RequestCtx`, `requireUser(ctx)` (401 problem+json without a user), `setRequestUser` (rebinds the logger with the hashed ID), `resolveRequestId` (valid `x-request-id` or UUIDv7). With `auth`, an `onRequest` hook resolves the session cookie of every `/v1/*` request and calls `setRequestUser` (`userId`, `tz` from `identity.user`).
- `auth/` (W06-1): see Auth below.
- `logger.ts`: pino JSON; `hashUserId` is HMAC-SHA256 keyed by `LOG_HASH_KEY`, first 16 hex (Q1a). Never log a raw user ID.
- `ids.ts`: `createCryptoRng` and `createCryptoIdGenerator` (node:crypto; kernel stays free of Node built-ins). Tests inject `createSeededRng`.
- `db.ts`: `createPool(config, logger, { queryTimeoutMs? })` (`DATABASE_URL`, app role, short timeouts, idle-error handler), `createAuthPool(config, logger)` (`AUTH_DATABASE_URL`, `kizuna_auth`) and `createWorkerPool(config, logger)` (`WORKER_DATABASE_URL`, worker role, 30 s query timeout).
- `logger.ts` scrubs and redacts `DATABASE_URL`, `WORKER_DATABASE_URL`, `AUTH_DATABASE_URL` (and their passwords), `LOG_HASH_KEY`, `AUTH_SECRET`, `GOOGLE_CLIENT_SECRET` and `RESEND_API_KEY`.
- `logger.ts` also has `toKernelLogger(pino)`: the kernel `Logger` shape for kernel code.

## Auth (W06-1; account §7.4, §7.5, §7.8)
- `auth/index.ts`: `createAuth({ pool, config, clock, newId, mailer, logger })` returns the `AuthService` (`handle`, `sessionUser`) that `buildApp({ auth })` mounts at `/auth/*` (GET, POST; public path `/api/auth/*` via the web proxy). Better Auth `1.7.29` (pinned exactly), self-hosted: magic link, Google, sign-out, get-session. Not a contracts-table route: the `/auth/*` mount is the one exception and is left out of `registered`.
- Database (Q1a, Q2a, Q5a): Better Auth's tables are `identity.user/session/account/verification`, reached only through `pool` (`kizuna_auth`). `auth/adapter.ts` wraps Better Auth's Kysely adapter: every Better Auth transaction is a kernel `withUserTx` with a reserved user ID, and creating a user also runs account `registerUser` (settings + `UserRegistered`), so the three rows commit together. Kysely runs on that transaction; nested Kysely transactions become savepoints. IDs come from `newId` (UUIDv7).
- Lifetimes (Q3a): magic link 15 min, single use; session 30 days, extended once older than 1 day. Cookie `kizuna.session_token` (`__Secure-` prefix when secure): HttpOnly, SameSite=Lax, Path=/, Secure except `NODE_ENV=development`.
- Timezone (Q4a): `timezone` in the JSON body of the sign-in start (magic-link request or Google start). Magic link: carried as `tz` in the emailed link; Google: in the OAuth state (`addOAuthServerContext`). Invalid or missing: UTC (account `signUpTimezone`).
- Linking: Google joins an existing email user only when Google reports `email_verified` (no trusted providers). Minimal PII: no profile image, no IP or user agent on sessions.
- Paths (`auth/path.ts`): Fastify decodes before routing (`/%761/things` reaches `/v1/things`), so the first onRequest hook sets `request.apiPath = normalisePath(request.url)` (decoded, slashes collapsed, no trailing slash; null if undecodable). The Origin check, the session hook, the rate limits and the URL handed to Better Auth all use it, never the raw URL.
- Origin check (`auth/origin.ts`, AC5): every non-GET/HEAD/OPTIONS request whose decoded path or matched route is under `/v1/*` or `/auth/*` (or whose path cannot be decoded) needs `Origin` (or, without one, the `Referer` origin) exactly in `WEB_ORIGINS`, else 403 problem+json. Tests that POST must send an allowed `origin` header.
- Rate limits (`auth/rate-limit.ts`, AC6): `POST /auth/sign-in/magic-link` 5 per client IP and 3 per email per sliding 10 min, then 429 problem+json with `Retry-After`. In memory, per instance (backlog). Client IP is Fastify's `request.ip`; `TRUST_PROXY` trusts one proxy hop: the client IP is the rightmost X-Forwarded-For entry (the one our proxy appended); the leftmost, client-set entries are ignored. Better Auth's own limiter is off.
- Mailer (`auth/mailer.ts`): `Mailer` port; `createMemoryMailer()` (`outbox`), `createResendMailer({ apiKey, from, fetch? })`, `selectMailer(config)` (memory in development and test, Resend in production). In development the link is also logged. W06-6: with the memory mailer `main.ts` passes `devMailbox` to `buildApp`, which serves `GET /dev/mailbox[?to=]` (`{ messages }`, public path `/api/dev/mailbox`) for e2e tests; never mounted in production.
- Tests: `auth/auth.int.test.ts` (Testcontainers; fakes `Date` and stubs `fetch` for Google), `hardening.int.test.ts` (encoded paths and spoofed X-Forwarded-For against the limits), `origin.test.ts`, `origin-path.test.ts`, `mailer.test.ts`, `config.test.ts`.

## Event worker (W05-4)
- Roles (Q4a, least privilege): the owner installs and migrates the `pgboss` schema at migrate time only: `pnpm db:migrate`, then `pnpm --filter @kizuna/server build && DATABASE_URL=<owner url> pnpm --filter @kizuna/server migrate:jobs`. Migration `0007_kernel_job_queue` creates `pgboss` empty and gives `kizuna_worker` DML (default privileges) on every table pg-boss creates in it; no CREATE. At runtime the worker logs in as `kizuna_worker` (`WORKER_DATABASE_URL`, Q5a) for pg-boss (`migrate: false`, `createSchema: false`, `reindex: false`, `schedule: false`), the relay and handler transactions (no BYPASSRLS: RLS applies; it inherits every `kizuna_app` grant). The API (`kizuna_app`, `DATABASE_URL`) can only insert outbox rows and has nothing on `pgboss`. Set the worker's password from config on the owner connection with `setWorkerRolePassword` (`@kizuna/persistence`).
- Start-up: per handler, `createQueue` then `updateQueue` for `<consumer>.<eventType>` with the retry settings and `deadLetter`, the same for `<consumer>.<eventType>.dead` with `DEAD_LETTER_SETTINGS`, `subscribe(eventType, queue)`, one `work` on the queue (batch 1, polling 2 s) and one on the dead-letter queue.
- Relay: a loop every 1 s (100 rows a pass, repeats at once while passes are full) runs kernel `relayOnce` with `boss.publish(type, envelope, { db: relay tx })`, so the send and `published_at` commit together (Q2a). Passes of one worker never overlap; SKIP LOCKED splits rows across workers.
- Retries (Q3a): 5 retries, backoff from 10 s, then `<consumer>.<eventType>.dead`. A throw on the last attempt logs at error with `eventId` (earlier attempts at warn).
- Dead letters: each worker also runs a `work` on every `.dead` queue (`createDeadLetterWorker`) that logs each job at error with `eventId`, `consumer`, `queue`, `deadLetter` and `jobId`, then completes it. So a job that expired or whose worker died is logged too, not only a final throw. Dead-letter queues (`DEAD_LETTER_SETTINGS`): no retries, completed jobs kept 30 days for replay (runbook W16); `findJobs('<queue>.dead')` lists them.
- Tests: `event-worker.test.ts` (Testcontainers, pg-boss): migrates as owner, `installJobQueue`, then runs commands and in-process dispatch on an app-role pool and the worker (pg-boss, relay, handlers) on a worker-role pool and URL.

## Me routes (W06-5)
- `createHandlers` gained `clock`, `newId` and `dispatcher`. `getMe` reads through `withUserTx`; `updateSettings` runs in `runCommand` and emits `SettingsChanged` only when something changed (Q2b: no Idempotency-Key). A kernel `ValidationError` with `details.field` answers 400 with `errors: [{ path: 'body.<field>' }]`. Test: `me.int.test.ts` (stub auth reads `x-test-user`).

## Session routes (W08-3)
- `startSession` and `getSession` call `@kizuna/drills`; `account` gives the study settings and learning days. `newSeed` (default `node:crypto`) seeds each plan. Without loaded content `POST /v1/sessions` is 503. `submitAnswers` and `completeSession` (W08-6) emit through the outbox and need no content. `GoneError` is 410. Test: `sessions.int.test.ts`.
- `buildApp` lower-cases the header names of a route's `headers` schema, because Node does so with the request.

## Content files (W10-4, `content-files.ts`)
- `GET /v1/content/release` gives `{ semver, indexUrl }`. With `CONTENT_BASE_URL` (the content network) the address is `<base>/releases/<semver>/web-index.json`; it is not checked that the file is there. Without it, in development, `CONTENT_FILES_DIR` (set by scripts/with-local-env.mjs) is served at `/dev/content/releases/<semver>/…`, and the address is a path on the web origin. Otherwise 503. Sessions never need it.
- The local route takes only names that publish writes, and is registered only when `NODE_ENV` is `development`. Test: `content-files.test.ts`.

## Environment and staging deploy (W06-4)
Staging is one Fly app (`apps/server/fly.toml`) with two process groups from one image (`apps/server/Dockerfile`, built from the repo root): `api` (`node dist/main.js`, scales to zero) and `worker` (`node dist/worker.js`, always on). Both groups share the app's Fly secrets. Region is a placeholder (`primary_region = "REPLACE_ME"`) until the owner picks one. Sources: **Fly secret** = `fly secrets set -a <app> NAME=value`; **Fly env** = `[env]` in fly.toml; **GitHub secret** = repository secret used only by `.github/workflows/deploy-staging.yml`.

| Variable | Read by | Source |
|---|---|---|
| `NODE_ENV` (`production`), `LOG_LEVEL`, `PORT` (3001), `TRUST_PROXY` (`true`) | api, worker (`NODE_ENV`, `LOG_LEVEL`) | Fly env |
| `CONTENT_BASE_URL` | api | Fly secret or env: `https://cdn.<domain>` (W15; optional) |
| `HOST` | api | default `0.0.0.0`, not set |
| `DATABASE_URL` | api (`kizuna_app`) | Fly secret: Neon pooled URL (transaction pooling; `SET LOCAL` works) |
| `AUTH_DATABASE_URL` | api (`kizuna_auth`) | Fly secret: Neon pooled URL |
| `WORKER_DATABASE_URL` | worker (`kizuna_worker`) | Fly secret: Neon direct (unpooled) URL (pg-boss needs session features) |
| `LOG_HASH_KEY` (16+), `AUTH_SECRET` (32+) | api, worker (`LOG_HASH_KEY`) | Fly secret |
| `WEB_ORIGINS`, `AUTH_BASE_URL`, `MAIL_FROM` | api | Fly secret (not sensitive; set with the others so one command covers them) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY` | api | Fly secret |
| `STAGING_DATABASE_URL_OWNER` | deploy job: `db:migrate`, `migrate:jobs` (as `DATABASE_URL`), `db:roles` | GitHub secret: Neon direct URL of the owner role |
| `STAGING_APP_DB_PASSWORD`, `STAGING_WORKER_DB_PASSWORD`, `STAGING_AUTH_DB_PASSWORD` | deploy job: `db:roles` (as `APP_DB_PASSWORD`, `WORKER_DB_PASSWORD`, `AUTH_DB_PASSWORD`) | GitHub secret; must equal the passwords inside the three Fly database URLs |
| `FLY_API_TOKEN` | deploy job | GitHub secret (`fly tokens create deploy`) |

- Deploy flow (paused until W15: `deploy-staging.yml` runs only by hand, on `main`): `pnpm db:migrate` (drizzle, then `migrate:jobs`), `pnpm db:roles`, `flyctl deploy --ha=false`. A failing step stops before the deploy. Pull requests run `staging-dry-run` in `ci.yml` (image build and size check, both entrypoints load, migrations and roles on a Postgres service container).
- Content release (AC4): `/ready` is 503 until a release is current in Neon. `release:load` is a one-off, run when the release changes, from a machine that has the built release. `release:build` uses the order of new kanji from `@kizuna/drills`, so build that first (`pnpm content:load` does it by itself): `pnpm turbo run build --filter=@kizuna/drills`, `pnpm --filter @kizuna/pipeline release:build <dir>`, then `DATABASE_URL=<owner direct URL> pnpm --filter @kizuna/pipeline release:load <dir>/<semver>/release.json.gz`. Then `curl https://<app>.fly.dev/ready` shows the semver. Not automated: building a release needs the pinned source files, which CI does not hold for deploys.
- Image: build stage `node:22-alpine` with `turbo prune`; runtime is plain `alpine:3.22` plus the Node binary, non-root `node` user, about 261 MB (sum of layers, uncompressed; 68 MB compressed). `docker image inspect` on the containerd store here shows 329 MB, an overstatement. Build: `docker build -f apps/server/Dockerfile -t kizuna-server .`
- CI test concurrency: `"concurrency": "2"` in `turbo.json` caps turbo at two parallel tasks everywhere (CI `verify` included). It also means at most two persistent tasks (such as `dev`) can run together.
- Not verified here (needs Neon and Fly): that Neon accepts `BYPASSRLS` in migration 0006, the first live deploy, and Fly's build context with `--config apps/server/fly.toml`.

## Commands
- `pnpm --filter @kizuna/server dev` (tsx watch; needs the env above, e.g. `DATABASE_URL=postgres://kizuna:kizuna@localhost:5432/kizuna`), `build` then `start` (or `start:worker` with `WORKER_DATABASE_URL`).

## Rules
- Add a feature route: add it to the contracts table, then a handler in `createHandlers`. No ad hoc `app.get`.
- `main.ts` listens, then `loadReleaseIndex(pool)` once (W05-5); `buildApp({ content })` gets a getter. `/ready` runs `select 1`, answers 503 until the index is loaded, and returns `release.semver`; `/health` never touches the database.
- Tests: `src/**/*.test.ts` (Vitest, `app.inject`). `ready.test.ts` uses Testcontainers (skips locally without Docker; never in CI).

### Staging web (W06-7)
Fly secrets for the web origin: `WEB_ORIGINS=https://staging.<domain>`, `AUTH_BASE_URL=https://staging.<domain>/api/auth` (so Google's redirect URI is `https://staging.<domain>/api/auth/callback/google`), `TRUST_PROXY=true` (the request arrives through Vercel then Fly). The session cookie is then `__Secure-kizuna.session_token` on the staging host: Secure, HttpOnly, SameSite=Lax (covered by `auth.int.test.ts`; `e2e/smoke` checks the OAuth-state cookie of the proxied sign-in). Smoke: `SMOKE_BASE_URL=https://staging.<domain> pnpm smoke:staging`.
