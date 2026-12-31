# kernel: rules for Claude

The small, pure foundation every module depends on (arch §2.2, §2.3). It depends on nothing.

## Public API (import from `@kizuna/kernel` only; `src/index.ts` is the single entry)
- Clock: `Clock`, `FakeClock`, `systemClock`, `createFixedClock(at)`, `createFakeClock(start)`.
- RNG: `Rng` (`nextUint32()`, `next()`), `createSeededRng(seed)`: sfc32 seeded via splitmix32. Deterministic, not cryptographically secure.
- IDs: `createIdGenerator({ clock, rng })` returns `() => string` making UUIDv7 (RFC 9562): 48-bit ms timestamp, version 7, variant 0b10, 42-bit monotonic counter (method 1), 32 random bits. Strictly increasing per generator. `isUuidV7(value)`.
- Errors: abstract `AppError` (`code`, `details?`, `cause`), `NotFoundError`, `ValidationError`, `ConflictError`, `ForbiddenError`, `GoneError`, `isAppError(e)`.
- Logger: `Logger`, `LogLevel`, `LogFields`, `LogEntry`, `noopLogger`, `createMemoryLogger()` (test double).
- Events: `DomainEvent<TType, TPayload>`, `createEvent({ newId, clock }, type, payload)`. Base types only; concrete events live in `packages/contracts`.

## Server-only API (`@kizuna/kernel/db`; `src/infra/index.ts`, W05-3 Q4a)
- `withUserTx(pool, ctx, fn)`: one transaction, `set_config('app.user_id', ctx.userId, true)`, passes `fn` a branded `UserTx`; commit on resolve, rollback and rethrow on throw. Repository functions for user-owned tables take `UserTx` only, so a pool or client is a compile error.
- `withMaintenanceTx(pool, actor, reason, fn)`: `SET LOCAL ROLE kizuna_maint` (bypasses RLS), then a `kernel.audit_log` row (action `maintenance`, `meta.reason`) in the same transaction. Works only from the owner connection. `MaintenanceTx` is not a `UserTx`.
- `getOrCreateEngineVersionSet(tx, versions)` (W07-1): the `kernel.engine_version_set` ID for these versions (key order ignored), safe when two transactions call it at once. `src/infra/exports.test.ts` pins the `./db` export list.
- Types: `UserTx`, `UserScope`, `MaintenanceTx`, `TxQuery`; `MAINTENANCE_ROLE`.
- Uses `pg` types only (`@types/pg` is a dev dependency); nothing in the main entry imports `infra/`. dependency-cruiser rule `kernel-db-server-only` bans it from `contracts` and `apps/web`.

## Events: outbox, relay, handlers, dispatch (`@kizuna/kernel/db`, W05-4)
- `appendToOutbox(tx, event)`: one `kernel.outbox` row on the caller's transaction; `id` = event ID, `topic` = event type, `payload` = the full envelope `{ id, type, occurredAt (ISO), payload }` (`toEnvelope` / `fromEnvelope`). Payload values must survive JSON (a `Date` comes back as a string).
- `runCommand({ pool, dispatcher, logger }, ctx, (tx, emit) => ...)`: one `withUserTx`; `emit` writes to the outbox; after commit the same event objects go to `dispatcher.dispatch` (awaited). Rollback: no row, no dispatch. A dispatch failure is logged (`eventId`) and never fails the command.
- `createDispatcher({ pool, handlers, logger })`: in-process delivery to every handler of the event's type; each failure logged at error with `eventId` and `consumer`, others still run.
- `relayOnce({ pool, publish, batchSize })` (`outbox.relay`): one transaction claims up to `batchSize` unpublished rows (oldest first, `FOR UPDATE SKIP LOCKED`), calls `publish(tx, event)` on that transaction, then sets `published_at` (Q2a). A failed publish rolls the batch back.
- `defineHandler<P>(consumer, eventType, fn)` returns an `EventHandler` (`consumer`, `eventType`, `queue`, `handle(pool, event)` → `'processed' | 'duplicate'`). One transaction: `withUserTx` when the payload has a string `userId`, else a plain one. `fn(tx, event)` gets `HandlerTx<P>`: `UserTx` when `P` has `userId: string` (repositories take it with no cast), else `TxQuery`. The runtime payload decides the transaction, so a `P` claiming `userId` on a payload without one gets an unscoped transaction and RLS blocks user rows. It inserts `(consumer, event_id)` into `kernel.processed_event` first, on conflict returns `duplicate`; else runs `fn(tx, event)`. Effects and the dedup row commit or roll back together; a throw rejects (the queue retries).
- Queues (Q1a): `queueName(consumer, eventType)` = `<consumer>.<eventType>`, one per consumer, subscribed to the event type. Dead letter (Q3a): `deadLetterQueueName` = `<consumer>.<eventType>.dead`.
- Retries (Q3a): `RETRY_POLICY` = `{ retryLimit: 5, retryDelay: 10, retryBackoff: true }` (6 attempts, exponential backoff from 10 s), then the dead-letter queue. A throw on the last attempt logs at error (`eventId`, `consumer`, `queue`, `deadLetter`), earlier ones at warn; the server's dead-letter worker also logs every dead-lettered job at error (apps/server/CLAUDE.md).
- Kernel has no pg-boss dependency: `apps/server/src/compose.ts` wires these to pg-boss (`startEventWorker`).
- Roles (Q4a, Q5a): `appendToOutbox`, `runCommand` and `createDispatcher` run in the API as `kizuna_app` (`INSERT` only on `kernel.outbox`; `SELECT, INSERT` on `kernel.processed_event`). `relayOnce` and queued `handle` calls run in the worker as `kizuna_worker` (`SELECT, UPDATE` on `kernel.outbox`, `SELECT, INSERT` only on `kernel.processed_event`, all by inheritance from `kizuna_app` except the outbox grants; no BYPASSRLS). `relayOnce` on an app pool fails with permission denied (migrations 0006, 0007).

## Layout
- `src/domain/`: pure code (`clock.ts` types and fixed/fake clocks, `rng.ts`, `ids.ts`, `errors.ts`, `events.ts`). The repo ESLint and dependency-cruiser `domain/` rules apply here.
- `src/clock.ts` (`systemClock`) and `src/logger.ts` stay outside `domain/` because they touch the wall clock or emit output.
- `src/index.ts` is the main entry; `src/exports.test.ts` pins its runtime export list. `src/infra/index.ts` is the `./db` entry (server only).
- `src/schema/tables.ts`: Drizzle source of the `kernel` schema, read only by drizzle-kit (`drizzle.config.ts`); migrations live in `packages/persistence/drizzle/` (`0005_kernel_schema.sql`).

## Rules
- `src/clock.ts` (`systemClock`) is the only kernel file that may read `Date.now()`. Inside `domain/` the repo ESLint rule forbids `Date.now`, `Math.random` and `new Date()`.
- No `Math.random` anywhere. Randomness comes from an injected `Rng`.
- No Node built-ins and no runtime dependencies. The only I/O is in `src/infra/`, through a `pg` pool the caller passes in.
- Everything new must be re-exported from `src/index.ts` (or `src/infra/index.ts` if it needs `pg`); `package.json` exports `"."` and `"./db"`.
- Out of scope here: concrete events, config loading, pg-boss itself (apps/server).

## How to test
- `pnpm verify:affected` from the repo root. Tests are `src/**/*.test.ts` (Vitest, fast-check for properties).
- `src/boundaries.test.ts` checks the public surface and that the ESLint and dependency-cruiser rules cover `domain/`.
