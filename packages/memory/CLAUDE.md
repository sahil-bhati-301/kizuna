# memory: rules for Claude

Memory traces, FSRS scheduling and trace stages (arch §2.2, §4.1–§4.3, §4.6). Spec digest: docs/specs/memory.md. May depend on `kernel` and `content` only (plus `ts-fsrs`).

## Public API (import from `@kizuna/memory` only; `src/index.ts` is the single entry)

- Grades: `Grade` (`'again' | 'good'`, no Hard or Easy in v1), `AnswerFacts`, `gradeAnswer(facts)`.
- Parameters: `FacetFamily`, `FACET_FAMILIES`, `FAMILY_PARAMS` (21 FSRS-6 weights per family; D₀ follows from w[4], w[5]), `DEFAULT_RETENTION` 0.90, `MIN_RETENTION` 0.80, `MAX_RETENTION` 0.95, `checkRetention(r)`, `InvalidRetentionError` (a kernel `ValidationError`).
- Scheduling: `FsrsMemory`, `scheduleTyped(prev, grade, at, { family, retention? })` (`prev = null` is the first rating), `retrievability(t, S, d)`, `nextInterval(S, r, d)`.
- Learning flow: `Trace`, `LearningDay`, `startTrace(lessonAt, { learningDay })`, `applyAnswer(trace, { mode, grade, at, practice? }, { family, retention?, learningDay })` returning `{ trace, countsForScheduling }`.
- Stages: `Stage`, `traceStage(trace | null)`.
- `replayTrace({ trace, asOf? }, events, ctx)` returns `{ trace, steps }`: pure, events in any order, sorted by `occurred_at`, `received_at`, ID; events before `asOf` are left out.
- Uncertainty (§4.4): `addEvidence(e, { mode, at })` (typed 1, multiple choice 0.5, fades over 60 days, same sum in any order), `fadeEvidence(e, now)`, `recallBelief(trace, now)` returning recall (R, or `prior_p` without S), alpha, beta, the 80% interval `low`/`high` (for display) and `sd` (rank "how unsure" by this). `DEFAULT_PRIOR` 0.5 until W19.
- Mastery (§4.6): `kanjiMastery(literal, traces, releaseIndex, { isCurriculumWord, enabledFacets? })`: stage of meaning, one segment per core primary reading, enabled flagged facets, `mastered`, `mature`. Pass `isCurriculumWord` of `drills`, never the words still waiting: a started word must count (W10-2).
- `missedDays(answers, lessons, learningDay)` (W10-5): pure; see the decisions below.
- `clampOccurredAt(occurredAt, { receivedAt, sessionStartedAt })`: at most `receivedAt`, at least the session start minus 24 h.
- `SCHEDULER_VERSION`: ts-fsrs and FSRS version plus the parameter set name. Change the set name when `FAMILY_PARAMS` or the scheduler options change.

## Commands (W07-2, server only; on the caller's `UserTx`)

- `startTraces(tx, deps, learner, items, { sessionId?, source? })` returns `{ created, existing }`, each in `items` order and with the trace's `source`: one Learning trace per item and facet, one `lesson` exposure per `(itemType, itemId)` with a new trace. Existing traces are untouched. Inserts run in sorted order (no deadlock).
- `recordReviews(tx, deps, learner, batch)` returns `{ outcomes, events }`: outcomes in batch order (`recorded`, `duplicate`, `unknown_trace`), events (`ReviewRecorded`, `TraceStageChanged`) in apply order. The caller emits the events in the same transaction. `deps.engineVersions` names the other components; memory adds `scheduler`.
- Each saved outcome of `recordReviews` also has `graduated` (this answer moved the trace out of Learning; false for a duplicate) and `reviewAt` (W08-6).
- `getSnapshot(tx, now, { learningDay, retention? })` returns `{ traces }`: every trace with `source`, stage, `state`, Learning `step`, `startedAt`, `dueAt`, `reviewAt`, `stability` and belief, in one query (three when something is due). `missedDays` (W10-5) is worked out only for due traces, else 0. Plan by and show `reviewAt` (W08-3 Q1a): in Learning the rule-based date, after graduation the moment recall falls to the target, and never before the learning day after the last typed answer that counts (W09-1). The stored `dueAt` can differ by days. The rule itself, `reviewAt(trace, family, retention, learningDay)`, is exported for tests and the simulation (W09-3).
- `getAnswerSpeeds(tx)` returns `AnswerSpeed[]` (`{ exerciseType, mode, seconds }`): the learner's median answer time per exercise type and input, only for kinds with 20 or more usable answers. One query. `medianSeconds(latenciesMs)` is the pure part, null below 20 (W09-1).
- `recordReviews` adds evidence (`n_eff`, `n_eff_at`) for each new answer, late ones included; a rebuild never recomputes it. `startTraces` sets `prior_p`.
- Lock order, never to be changed in one place only: engine version set, traces by ID, keys ascending, then apply (clamped time, then batch order). Read further traces with `getByIds`, which takes no lock.
- An unknown trace claims no key. `stage` and `dueAt` in an outcome are the trace after the whole batch.
- Late typed answers that count (`occurred_at <= last_review_at`): `rebuildTrace` replays the stored scheduling events plus the late one from `initial_state`, under the same row lock, and sets `replayed_at` (never moved back). The late event is inserted after the replay, once, with `pre_*`/`post_*` from its place in the history. Late multiple choice or practice never rebuilds.
- `deps.loadCheckpoint(tx, traceId)` is the seam for `trace_checkpoint` (W16); absent means none. An answer from before `asOf` is stored with null `pre_*`/`post_*`, and replay ignores it.
- Payload types `ReviewRecordedPayload` and `TraceStageChangedPayload` mirror the schemas in `contracts`, which memory may not import.

## Repositories (W07-1, server only)

Every method takes a `UserTx`, scopes by `app.user_id` and is in `isolationRegistry` (packages/persistence/test/isolation.ts). IDs and times are passed in.

- `traceRepo`: `insertNew(tx, record)` (false if the item and facet already have a trace), `lockByIds(tx, ids)` (`FOR UPDATE`, ascending ID order), `getByIds(tx, ids)` (same order, no lock), `getByItems(tx, items)` (by item and facet, no order, no lock), `listForUser(tx)`, `update(tx, id, progress)` (false if none). Types `TraceRecord`, `TraceProgress`, `TraceRecordState`, `TraceSource`, `ItemType`, `Facet`.
- `reviewEventRepo` (append-only): `insert`, `getByRef(tx, { reviewEventId, receivedAt })`, `listSchedulingEvents(tx, traceId, receivedSince)` (scheduling events only, bound inclusive, by `occurred_at`, `received_at`, id), `recentLatencies(tx, { maxMs, perKind, scan })` (answer times per exercise type and `mode`, newest first). Every record names its `mode` (`typed` or `mc`). `pre*`/`post*` are `real`, so they come back rounded.
- `reviewIdempotencyRepo.claim(tx, { idempotencyKey, reviewEventId, receivedAt })`: `{ claimed: true }`, or the earlier `reviewEventId` and `receivedAt`. Keys are per user. READ COMMITTED only.
- `reviewIdempotencyRepo.listUsed(tx, keys)`: the keys this user has used before, without a lock (W08-6).
- `reviewEventRepo.listCounting(tx, traceIds)`: the counting answers of many traces (W10-5).
- `exposureRepo.insert`, `exposureRepo.listTaughtAgain(tx, traceIds)`.
- `scheduler_params` has no repository: `FAMILY_PARAMS` in code is the only parameter set in use.

## Layout

- `src/domain/`: pure code (`grade.ts`, `params.ts`, `schedule.ts`, `learning.ts`, `stage.ts`, `clamp.ts`, `replay.ts`, `uncertainty.ts`, `beta.ts`, `mastery.ts`, `review-at.ts`, `answer-speed.ts`, `row-mapping.ts`). The repo ESLint and dependency-cruiser `domain/` rules apply.
- `src/domain/row-mapping.ts` (not exported): `traceToRow`, `rowToTrace`, `initialStateToTrace` (dates come back from ISO strings). `graduated` is stored as `review`; `memory.dueAt` is not stored. A row in state `new` or `suspended` throws.
- `src/app/`: the commands (`start-traces.ts`, `record-reviews.ts`), the rebuild (`rebuild-trace.ts`), the snapshot (`get-snapshot.ts`) and the speeds (`get-answer-speeds.ts`). No SQL here.
- `src/infra/`: the repositories (pg types only, from `@kizuna/kernel/db`).
- `src/schema/tables.ts`: Drizzle source of the `memory` schema, read only by drizzle-kit.
- `src/domain/__golden__/`: byte-exact `toMatchFileSnapshot` goldens, excluded from Prettier. Regenerate only on an intentional ts-fsrs or parameter change.
- `src/index.ts` is the only entry; `src/exports.test.ts` pins its runtime export list.

## Decisions (W10-6)

- `startTraces` with `source: 'self_report'` ("I already know this") uses `startKnownTrace`: graduated, S of 14 days (`KNOWN_STABILITY_DAYS`), D as after a right first answer, no answers and no evidence, due when recall reaches the target. It writes the same `lesson` exposure, at the trace's `created_at`, so it starts no count of missed days.
- `isBeforeStart(creationState, at)`: an answer from before the time of a creation state that has a memory. It is saved with `counts_for_scheduling = false` and null `pre_*`/`post_*`, adds evidence, and never moves the schedule; a replay leaves it out too. It looks at the creation state only, so the order of arrival plays no part. Placement and import (Phase 3) get the same rule. A lesson trace has no such moment: its first answer may be older than the trace.

## Decisions (W10-5)

- `missedDays`: learning days in a row, up to the latest with an answer, whose first counting answer was wrong, since the item was last taught again. Worked out from the stored answers, never saved, so late answers need no repair. 3,000 due traces with 36,000 answers take about 0.15 s.
- Teaching again is a `lesson` exposure of the item, so it restarts the count of all its facets. Its time is the first counting answer of its session, or else the time stored. At the same instant a right answer wins. All of this keeps the number free of the order of arrival.
- An exposure with the `created_at` of one of the item's traces only marks a start (`startTraces`) and never restarts a count: a word's second facet starts without a card. Whoever writes a `lesson` exposure for a card shown again must not use that time.

## Decisions (W09-5)

- `practice: true` on a typed answer: it is saved with `mode = 'typed'` and `counts_for_scheduling = false`, and adds evidence with weight 1. S, D, dates, stage and step stay, in Learning too, and it is never part of a rebuild. For multiple choice it changes nothing.
- `countsForScheduling` in `domain/learning.ts` is the only place that says which answers schedule. Do not read typed or choice from the stored flag: use `mode`.
- The caller decides what is practice (packages/drills/CLAUDE.md, W09-5).

## Decisions (W09-1)

- `reviewAt` is at least `learningDay(lastReviewAt, 1)` (Q2a), in Learning too, so a time-zone change moves it with the learning day. Without a typed answer it stays `dueAt`.
- `learningDay` costs 0.1 ms or more a call, so `reviewAt` asks only when the rule gives less than 4 days, longer than any learning day.
- Speeds (Q4a) look at the newest 2,000 answers, drop those without a time or over 60 s, and use the last 100 of each kind.
- The stored `due_at` stays the library's date and is not levelled over days (Q5a).

## Decisions (W04-1)

- `ts-fsrs` is pinned to exactly 5.4.2 (FSRS-6, Node ≥ 20; 6.x needs Node 24). Only the legacy `fsrs()` API is used: its fuzz seed comes from review time, reps and D·S, so it is deterministic. Do not switch to the 6.x middleware API without a `cardId` (it falls back to `Math.random`).
- `enable_short_term = false`: short-term steps run in-session through the Learning flow; FSRS sees day-scale reviews only. Every rated card is in the FSRS Review state.
- Learning flow: MC answers move only the in-session step and never change S, D or `due_at`. The first typed answer is the first FSRS rating; Good graduates. A wrong typed answer before the first come-back day keeps the next learning day (Q7); from the come-back day on, it sets two learning days (Q4a). `Trace.cameBack` records that switch. Learning days are injected; no time zone logic here.
- Stage boundaries are half-open: Learning S < 1, Young [1, 7), Mature [7, 30), Strong [30, 90), Mastered ≥ 90 days.

## Rules

- No I/O outside `src/infra/`, no `Date.now()`, no `Math.random()`, no `new Date()` without arguments. Time comes in as an argument.
- Never mutate an input trace or memory; return new objects.
- Out of scope until later WPs: writing checkpoints (W16), fitted priors and parameters (§4.5, W19), load balancing (look again after W09-4), group mastery (W13).

## How to test

- `pnpm verify:affected` from the repo root. Tests are `src/**/*.test.ts` (Vitest, fast-check for properties). The commands and repositories are tested against Postgres in packages/persistence/test/ (`record-reviews.test.ts`, `isolation.ts`).
- Random histories (W07-5): `src/domain/memory.property.test.ts` (pure) and `packages/persistence/test/memory-properties.test.ts` (Postgres: any delivery, and batches at once). The Postgres one runs against the built `dist` of this package, so build first.
- A failure starts with the command that repeats it: `MEMORY_PROPERTY_SEED=… MEMORY_PROPERTY_PATH=… pnpm --filter @kizuna/<memory|persistence> exec vitest run <file> -t '<test>'`. Use it directly: turbo (`pnpm verify*`) strips these variables. A race between batches may need several tries.
