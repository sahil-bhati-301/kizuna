# persistence: rules for Claude

Migrations for every module (one journal), local database set-up and the test harness (arch §3, §8).

## Commands (from the repo root)
- `pnpm db:up`: `docker compose up -d --wait`; returns once Postgres is healthy, with a 60 s limit. Credentials: kizuna/kizuna, database kizuna, port 5432.
- `pnpm db:migrate`: `drizzle-kit migrate`, then builds `@kizuna/server` and runs its `migrate:jobs` (pg-boss install), both against `DATABASE_URL` (defaults to the compose database; owner role). Migrations live in `packages/persistence/drizzle/`. `pnpm db:down` stops the database.
- Config: `drizzle.config.ts` at the root. Each module keeps its Drizzle schema in `packages/<module>/src/schema/` and lists it in `schema`.
- New migration: `npx drizzle-kit generate --name <module>_<what>` (or `--custom` for hand-written SQL). One journal, one ordered history; name every file with its module (W05-3 Q1a).
- `pnpm db:roles` (W06-4): `src/roles-cli.ts` sets the `kizuna_app`, `kizuna_worker` and `kizuna_auth` passwords on the owner connection `DATABASE_URL` from `APP_DB_PASSWORD`, `WORKER_DB_PASSWORD` and `AUTH_DB_PASSWORD` (all three required; error names variables, never values). Idempotent (`ALTER ROLE … PASSWORD`), run on every deploy; prints only the role names. Test: `test/roles.test.ts`.
- Local DB: after `pnpm db:migrate`, `kizuna_app`, `kizuna_worker` and `kizuna_auth` have no password. Set them from config with `setAppRolePassword`, `setWorkerRolePassword` and `setAuthRolePassword` (never in a migration).

## Public API (`src/index.ts` only)
- `runMigrations(pool)`, `migrationsFolder`, `APP_ROLE` (`'kizuna_app'`), `WORKER_ROLE` (`'kizuna_worker'`), `AUTH_ROLE` (`'kizuna_auth'`), `setAppRolePassword`, `setWorkerRolePassword` and `setAuthRolePassword` (each `(pool, password)`, run on the owner connection), `applyRolePasswords(pool, env)` and `ROLE_PASSWORD_ENV`.

## Test harness (`test/harness.ts`)
- `startTestDatabase()` starts a fresh Postgres 16 container per test file, migrates it and returns `{ pool, begin, createAppPool, createWorkerPool, workerConnectionString, stop }`. `pool` is the owner (superuser; RLS does not apply). `begin()` opens a transaction; roll it back in `afterEach` for isolation. `createAppPool({ max })` returns a pool logged in as `kizuna_app` (the API: commands, in-process dispatch), `createWorkerPool({ max })` one logged in as `kizuna_worker` (relay, queued handler runs); random passwords per container. Call `stop()` in `afterAll`; it ends open app and worker pools too.
- Hook timeout 120 s (`vitest.config.ts`): container start-up under parallel load.
- Needs Docker. Locally, with no Docker daemon, the suite skips with a printed reason. With `CI=true` it never skips: a missing Docker fails.
- Ryuk and image pulls need network; first run is slow (hence the 120 s hook timeout).

## Content release flag
- Migration `0004_content_release_current_flag.sql`: the only UPDATE the immutability trigger lets through on `content_release` is `is_current` true to false; a partial unique index allows one current release (W03-5).

## Roles and RLS (W05-3)
- `0005_kernel_schema.sql`: the kernel schema, `kernel.uuid_v7()` (id default) and `kernel.enable_user_rls(regclass)`: enables and forces RLS and adds policy `user_isolation` (USING and WITH CHECK `user_id = nullif(current_setting('app.user_id', true), '')::uuid`). Missing or empty setting: no rows, writes fail. Owner only (EXECUTE revoked from PUBLIC).
- `0006_kernel_roles.sql`: `kizuna_app` (LOGIN, no BYPASSRLS, owns nothing) and `kizuna_maint` (BYPASSRLS, NOLOGIN, granted to the migrating role only). Default privileges give `kizuna_maint` DML on everything the owner creates; grant `kizuna_app` its DML explicitly in each module migration. `kizuna_app` has no privilege on `kernel.audit_log`: only the maintenance path writes audit rows.
- `0007_kernel_job_queue.sql` (W05-4 Q4a, Q5a): creates `kizuna_worker` (LOGIN, no BYPASSRLS, owns nothing; member of `kizuna_app` WITH INHERIT TRUE, SET FALSE, so it has every app grant, user tables included, and RLS applies). Worker: `SELECT, UPDATE` on `kernel.outbox`, only the inherited `SELECT, INSERT` on `kernel.processed_event` (no UPDATE or DELETE: dedup rows cannot be wiped), USAGE plus default DML on the `pgboss` tables and sequences (no CREATE). Revokes `SELECT, UPDATE` on `kernel.outbox` from `kizuna_app`: the app only inserts outbox rows and has nothing on `pgboss`. It keeps `SELECT, INSERT` on `kernel.processed_event` (in-process dispatch). The owner creates `pgboss` empty, then installs pg-boss into it (`migrate:jobs` in apps/server).
- `0008_identity_schema.sql` (W06-1 Q1a, Q2a, Q5a): the identity schema. `user_settings` is user-owned (foreign key to `user`, ON DELETE CASCADE; RLS; `kizuna_app` SELECT, INSERT, UPDATE). `kizuna_auth` (LOGIN, no BYPASSRLS, owns nothing): DML on `identity.session`, `account`, `verification`; SELECT, INSERT, UPDATE on `identity.user` (no RLS on those four; `kizuna_app` has nothing on them); INSERT only on `identity.user_settings` (RLS applies) and `kernel.outbox` (USAGE on kernel for that). Nothing on content or pgboss.
- A user-owned table: `user_id uuid NOT NULL`, then `SELECT kernel.enable_user_rls('<schema>.<table>'::regclass)` and `GRANT ... TO kizuna_app` in the same migration (the worker inherits it; never grant user tables to `kizuna_worker` directly), and its repository methods (taking `UserTx`) go in `isolationRegistry`.

## Memory schema (W07-1)
- `0011_memory_schema.sql`: tables generated from packages/memory/src/schema/tables.ts; `PARTITION BY`, partitions, RLS and grants are hand-written. `kizuna_app`: SELECT, INSERT, UPDATE on `memory_trace`; SELECT, INSERT on `review_event`, `review_idempotency`, `exposure_event`; SELECT on `scheduler_params` (own and population rows, no write policy).
- `0015_memory_exposure_item_index.sql` (W10-5): the index by user and item that `listTaughtAgain` needs.
- `review_event` is partitioned by month on `received_at` (UTC), plus `review_event_default`. `memory.ensure_review_event_partitions(from_at, months_ahead)` (owner only) creates missing months, each with forced RLS and no app or worker privilege. The migration made the current month and the next 24; the monthly job is W16. A month with rows already in the default partition cannot be created until they are moved.
- A test that migrates part of the journal must cut it at a migration, not filter one out: Drizzle skips migrations older than the last one applied.
- `0014_review_event_mode.sql` (W09-1): `review_event.mode` (`typed` or `mc`), not null, no default. Old rows are filled from `counts_for_scheduling` with `ALTER COLUMN … TYPE … USING`. RLS is forced, so a plain UPDATE by an owner that is not a superuser finds no rows: fill user-owned tables this way.
- A CHECK added to a partitioned table names its columns without schema and table (drizzle-kit writes them in full, and Postgres then fails on the partitions).

## Drills schema (W08-2)
- `0012_drills_schema.sql`: `drills.exercise_spec`, shared by all learners. No `user_id`, so no RLS; `kizuna_app` has SELECT and INSERT only, and no learner data may go into a spec.
- `0013_drills_session.sql` (W08-3): `drills.session`, user-owned with forced RLS. `kizuna_app`: SELECT, INSERT, and UPDATE on `status`, `progress`, `completed_at` and `summary` only, so a stored plan cannot change.

## Isolation harness (`test/isolation.ts`)
- `createFixtureTable(db)`: `test_fixture.note`, never in a migration (Q3a). `noteRepo` is the fixture repository.
- `assertIsolated(method, setup, db)`: seeds as a fresh user A, calls the method as a fresh user B (both via `withUserTx` on an app pool; B's calls are rolled back) and throws if any string value of A's rows (ids and text such as `body`) is returned, if any of A's rows in any RLS table is changed, deleted or added, or if B's result changes after A and a new user C seed more rows (catches counts and aggregates; ids and timestamps are masked). Seed distinctive text.
- `assertIsolated` first inserts an `identity.user` row (as owner) for each of A, B and C, so tables with a foreign key to `identity.user` accept their rows.
- `isolationRegistry`: `{ name, setup, method }[]`; `isolation.test.ts` runs every entry. Register each new repository method there.
