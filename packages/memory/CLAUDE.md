# memory: rules for Claude

Memory traces, FSRS scheduling and trace stages (arch §2.2, §4.1–§4.3, §4.6). Spec digest: docs/specs/memory.md. May depend on `kernel` and `content` only (plus `ts-fsrs`).

## Public API (import from `@kizuna/memory` only; `src/index.ts` is the single entry)
- Grades: `Grade` (`'again' | 'good'`, no Hard or Easy in v1), `AnswerFacts`, `gradeAnswer(facts)`.
- Parameters: `FacetFamily`, `FACET_FAMILIES`, `FAMILY_PARAMS` (21 FSRS-6 weights per family; D₀ follows from w[4], w[5]), `DEFAULT_RETENTION` 0.90, `MIN_RETENTION` 0.80, `MAX_RETENTION` 0.95, `checkRetention(r)`, `InvalidRetentionError` (a kernel `ValidationError`).
- Scheduling: `FsrsMemory`, `scheduleTyped(prev, grade, at, { family, retention? })` (`prev = null` is the first rating), `retrievability(t, S, d)`, `nextInterval(S, r, d)`.
- Learning flow: `Trace`, `LearningDay`, `startTrace(lessonAt, { learningDay })`, `applyAnswer(trace, { mode, grade, at }, { family, retention?, learningDay })` returning `{ trace, countsForScheduling }`.
- Stages: `Stage`, `traceStage(trace | null)`.

## Repositories (W07-1, server only)
Every method takes a `UserTx`, scopes by `app.user_id` and is in `isolationRegistry` (packages/persistence/test/isolation.ts). IDs and times are passed in.
- `traceRepo`: `insertNew(tx, record)` (false if the item and facet already have a trace), `lockByIds(tx, ids)` (`FOR UPDATE`, ascending ID order), `listForUser(tx)`, `update(tx, id, progress)` (false if none). Types `TraceRecord`, `TraceProgress`, `TraceRecordState`, `TraceSource`, `ItemType`, `Facet`.
- `reviewEventRepo` (append-only): `insert`, `getByRef(tx, { reviewEventId, receivedAt })`, `listSchedulingEvents(tx, traceId, receivedSince)` (scheduling events only, bound inclusive, by `occurred_at`, `received_at`, id). `pre*`/`post*` are `real`, so they come back rounded.
- `reviewIdempotencyRepo.claim(tx, { idempotencyKey, reviewEventId, receivedAt })`: `{ claimed: true }`, or the earlier `reviewEventId` and `receivedAt`. Keys are per user. READ COMMITTED only.
- `exposureRepo.insert`.
- `scheduler_params` has no repository: `FAMILY_PARAMS` in code is the only parameter set in use.

## Layout
- `src/domain/`: pure code (`grade.ts`, `params.ts`, `schedule.ts`, `learning.ts`, `stage.ts`). The repo ESLint and dependency-cruiser `domain/` rules apply.
- `src/infra/`: the repositories (pg types only, from `@kizuna/kernel/db`).
- `src/schema/tables.ts`: Drizzle source of the `memory` schema, read only by drizzle-kit.
- `src/domain/__golden__/`: byte-exact `toMatchFileSnapshot` goldens, excluded from Prettier. Regenerate only on an intentional ts-fsrs or parameter change.
- `src/index.ts` is the only entry; `src/exports.test.ts` pins its runtime export list.

## Decisions (W04-1)
- `ts-fsrs` is pinned to exactly 5.4.2 (FSRS-6, Node ≥ 20; 6.x needs Node 24). Only the legacy `fsrs()` API is used: its fuzz seed comes from review time, reps and D·S, so it is deterministic. Do not switch to the 6.x middleware API without a `cardId` (it falls back to `Math.random`).
- `enable_short_term = false`: short-term steps run in-session through the Learning flow; FSRS sees day-scale reviews only. Every rated card is in the FSRS Review state.
- Learning flow: MC answers move only the in-session step and never change S, D or `due_at`. The first typed answer is the first FSRS rating; Good graduates. A wrong typed answer before the first come-back day keeps the next learning day (Q7); from the come-back day on, it sets two learning days (Q4a). `Trace.cameBack` records that switch. Learning days are injected; no time zone logic here.
- Stage boundaries are half-open: Learning S < 1, Young [1, 7), Mature [7, 30), Strong [30, 90), Mastered ≥ 90 days.

## Rules
- No I/O, no `Date.now()`, no `Math.random()`, no `new Date()` without arguments. Time comes in as an argument.
- Never mutate an input trace or memory; return new objects.
- Out of scope until later WPs: `startTraces`, `recordReviews` and replay (W07-2, W07-3), uncertainty and priors (§4.4, §4.5), parameter fitting, load balancing (W09), kanji and group mastery.

## How to test
- `pnpm verify:affected` from the repo root. Tests are `src/**/*.test.ts` (Vitest, fast-check for properties).
