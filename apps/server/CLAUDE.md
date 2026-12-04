# server: rules for Claude

`apps/server` is the composition root: it reads config, builds the clock, ID generator, logger and pool, registers the `@kizuna/contracts` route table on Fastify and serves it (arch §8.2, §7.3). The worker entrypoint lives here too.

## Layout (`src/`)
- `config.ts`: Zod env schema, `parseConfig(env)` throws `ConfigError` (one line naming each variable, never its value). Variables: `DATABASE_URL`, `LOG_HASH_KEY` (required, 16+ chars), `PORT` (3001), `HOST`, `LOG_LEVEL`, `NODE_ENV`. `parseWorkerConfig(env)` (worker): `WORKER_DATABASE_URL` (required; logs in as `kizuna_worker`), `LOG_HASH_KEY`, `LOG_LEVEL`, `NODE_ENV`; never reads `DATABASE_URL`. `parseMigrateConfig(env)` (`--migrate-jobs`): `DATABASE_URL` only (the owner's URL there).
- `main.ts`, `worker.ts`: the only files that read `process.env` (ESLint `no-restricted-properties` enforces it). `worker.ts` runs the event worker with the `handlers` list it declares (empty until W06); `worker.ts --migrate-jobs` is the owner's pg-boss install step.
- `compose.ts`: `startEventWorker({ pool, connectionString, logger, handlers, relayIntervalMs?, relayBatchSize?, pollingIntervalSeconds?, retry? })` returns `{ boss, relayOnce(), stop() }`. See Event worker below.
- `job-queue.ts`: `runtimeBossOptions(url)` and `installJobQueue(ownerUrl)`.
- `app.ts`: `buildApp(deps)` returns `{ app, registered }`. Routes come only from the contracts table via `fastify-type-provider-zod`; a table route without a handler in `routes.ts` `createHandlers` stops start-up. `assertRoutesMatchTable(registered, routes)` checks both directions (main calls it).
- `errors.ts`: `mapError` and the handlers. Kernel `ValidationError` 400, `ForbiddenError` 403, `NotFoundError` 404, `ConflictError` 409, `UnauthenticatedError` 401, `UnavailableError` 503, Zod validation 400 with `errors`, unknown 500 with a generic detail (logged, never leaked). All carry `requestId` and `application/problem+json`.
- `ctx.ts`: `RequestCtx`, `requireUser(ctx)` (W06 auth fills `userId` with `setRequestUser`, which rebinds the logger with the hashed ID), `resolveRequestId` (valid `x-request-id` or UUIDv7).
- `logger.ts`: pino JSON; `hashUserId` is HMAC-SHA256 keyed by `LOG_HASH_KEY`, first 16 hex (Q1a). Never log a raw user ID.
- `ids.ts`: `createCryptoRng` and `createCryptoIdGenerator` (node:crypto; kernel stays free of Node built-ins). Tests inject `createSeededRng`.
- `db.ts`: `createPool(config, logger, { queryTimeoutMs? })` (`DATABASE_URL`, app role, short timeouts, idle-error handler) and `createWorkerPool(config, logger)` (`WORKER_DATABASE_URL`, worker role, 30 s query timeout).
- `logger.ts` scrubs and redacts `DATABASE_URL`, `WORKER_DATABASE_URL` (and their passwords) and `LOG_HASH_KEY`.
- `logger.ts` also has `toKernelLogger(pino)`: the kernel `Logger` shape for kernel code.

## Event worker (W05-4)
- Roles (Q4a, least privilege): the owner installs and migrates the `pgboss` schema at migrate time only: `pnpm db:migrate`, then `pnpm --filter @kizuna/server build && DATABASE_URL=<owner url> pnpm --filter @kizuna/server migrate:jobs`. Migration `0007_kernel_job_queue` creates `pgboss` empty and gives `kizuna_worker` DML (default privileges) on every table pg-boss creates in it; no CREATE. At runtime the worker logs in as `kizuna_worker` (`WORKER_DATABASE_URL`, Q5a) for pg-boss (`migrate: false`, `createSchema: false`, `reindex: false`, `schedule: false`), the relay and handler transactions (no BYPASSRLS: RLS applies; it inherits every `kizuna_app` grant). The API (`kizuna_app`, `DATABASE_URL`) can only insert outbox rows and has nothing on `pgboss`. Set the worker's password from config on the owner connection with `setWorkerRolePassword` (`@kizuna/persistence`).
- Start-up: per handler, `createQueue` then `updateQueue` for `<consumer>.<eventType>` with the retry settings and `deadLetter`, the same for `<consumer>.<eventType>.dead` with `DEAD_LETTER_SETTINGS`, `subscribe(eventType, queue)`, one `work` on the queue (batch 1, polling 2 s) and one on the dead-letter queue.
- Relay: a loop every 1 s (100 rows a pass, repeats at once while passes are full) runs kernel `relayOnce` with `boss.publish(type, envelope, { db: relay tx })`, so the send and `published_at` commit together (Q2a). Passes of one worker never overlap; SKIP LOCKED splits rows across workers.
- Retries (Q3a): 5 retries, backoff from 10 s, then `<consumer>.<eventType>.dead`. A throw on the last attempt logs at error with `eventId` (earlier attempts at warn).
- Dead letters: each worker also runs a `work` on every `.dead` queue (`createDeadLetterWorker`) that logs each job at error with `eventId`, `consumer`, `queue`, `deadLetter` and `jobId`, then completes it. So a job that expired or whose worker died is logged too, not only a final throw. Dead-letter queues (`DEAD_LETTER_SETTINGS`): no retries, completed jobs kept 30 days for replay (runbook W16); `findJobs('<queue>.dead')` lists them.
- Tests: `event-worker.test.ts` (Testcontainers, pg-boss): migrates as owner, `installJobQueue`, then runs commands and in-process dispatch on an app-role pool and the worker (pg-boss, relay, handlers) on a worker-role pool and URL.

## Commands
- `pnpm --filter @kizuna/server dev` (tsx watch; needs the env above, e.g. `DATABASE_URL=postgres://kizuna:kizuna@localhost:5432/kizuna`), `build` then `start` (or `start:worker` with `WORKER_DATABASE_URL`).

## Rules
- Add a feature route: add it to the contracts table, then a handler in `createHandlers`. No ad hoc `app.get`.
- `main.ts` listens, then `loadReleaseIndex(pool)` once (W05-5); `buildApp({ content })` gets a getter. `/ready` runs `select 1`, answers 503 until the index is loaded, and returns `release.semver`; `/health` never touches the database.
- Tests: `src/**/*.test.ts` (Vitest, `app.inject`). `ready.test.ts` uses Testcontainers (skips locally without Docker; never in CI).
