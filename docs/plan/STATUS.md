# STATUS

Phase 1 · Week W11 (Session client): all 5 WPs done · Updated: W11-4 (2027-01-01)

## Next step
- All week 11 jobs are built. Next, once the owner asks: the W11 retro (/retro W11) and the W12 plan (/plan-week W12). Faults found in O-16 go into W12.
- The workload gate passes on all three parts (94.5% within time, recall 88%, 387 kanji) and **blocks CI**. Without the assumption of ADR-0003 recall is 75%. Figures: docs/plan/adr/ADR-0002-launch-facet-set.md, last update.

## Active WPs
- (none)

## Handoff notes for W11
- Commands: `runCommand(deps, ctx, (tx, emit) => …)`; module functions take `UserTx` and return events for the caller to `emit` (pattern: `updateSettings` in packages/account). Events go in the `contracts` registry. Handlers: `defineHandler`, registered in `apps/server/src/compose.ts`.
- User-owned tables: create in a migration, call `kernel.enable_user_rls('<schema>.<table>')`, grant `kizuna_app` explicitly, take `UserTx`, add every method to `isolationRegistry`. Next migration number: 0016.
- Routes: add to the `contracts` table, run its `openapi` script, then add the handler in `createHandlers`.
- `memory`: `startTraces`, `recordReviews`, `getSnapshot`, `getAnswerSpeeds`. Lock order in `recordReviews`: engine version set, traces by ID, keys ascending. Check IDs and dates before calling; a trace ID that is not a UUID fails the whole batch.
- `drills`: `selectItems` (pure, `domain/select.ts`), `planSession` (pure, `domain/planner.ts`), `sequence` (pure, `domain/sequence.ts`), `startSession`, `getSession`, `submitAnswers`, `completeSession`; `grade` in `drills/grading`. Session screen: apps/web `features/session`; the shared rules (put a miss back, pacing) are in `drills/session`. Browser test: apps/web/e2e/session.spec.ts.
- `drills` may import `memory`, `content` and `kernel`, not `account`; `apps/server` passes in retention, goal, daily limit and learning days.
- Marking (W11-5): `GRADER_VERSION` is `grading-2`; `kanaWhileTyping` in `drills/grading` is used by `KanaField` in apps/web (W11-2).
- Planner: `PLANNER_VERSION` is `planner-10`; golden plans change only with a new version. A failed property test prints how to repeat it (packages/drills/CLAUDE.md). The simulated learners' values are fixed; a change needs an ADR.
- New kanji (W10-1): `defaultTrack`, `offerNew`; `lesson` on each new item of a session, for the lesson screen. After a change of the track run `pnpm sim:snapshot`.
- Words (W10-2): `curriculumWords`, `waitingWords`, `offerWords`, `isCurriculumWord` (for `kanjiMastery`); turns in `selectItems`; `wordsStarted` in the summary.
- Kanji details (W10-4): `useKanjiDetail(kanji)` in apps/web `shared/content`, from the files of `pnpm content:load`; `GET /v1/content/release`. Null details are normal; show `credits` with the data.
- Lesson screen (W10-3): `features/kanji` in apps/web; late files must move nothing on the card (apps/web/CLAUDE.md, "Lesson card").
- Skipping a kanji (W10-6): `markKnown`, `startTraces` with `source: 'self_report'`, `SnapshotTrace.source`, `skippedBy`, `itemActionRoute`. Further item actions (W13-3) go on the same route.
- Answers in the browser (W11-3): `useAnswers()` gives `store` and `outbox`; `resumeSession` plays kept answers again through the reducer, so new session rules go there. An answer with `attempt: 2` never counts for the schedule (W11-1).
- Keys on the session screen (W11-2): switch every new one off while the help is open; a new reason code needs a sentence in `why-this.tsx`.
- Phones (W11-4): `pnpm dev:phone`, `newId` instead of `crypto.randomUUID`, `newLearner` and `fits` in the browser tests (apps/web/CLAUDE.md, "Phones").
- Teaching again (W10-5): `SnapshotTrace.missedDays`, reason `RETEACH`, `RETEACH_AFTER_DAYS`; the card is a `lesson` exposure. Report the gate with and without `--reteach 0`.
- Auth: `requireUser(ctx)` gives `ctx.userId` and `ctx.tz`.

## Owner tasks
- O-14: a real session on your own computer, 5 notes, starting with sign-in. Needs Docker Desktop first. Include the lesson screen for lessons 1 to 3 (docs/runbooks/local.md).
- O-16 (ready): the phone and keyboard checklist, 45 minutes: docs/runbooks/devices.md.
- O-6: re-verify licences at source (KANJIDIC2, KRADFILE, KanjiVG, JMdict, JmdictFurigana, Tatoeba, Unihan); before the dataset is used publicly.
- O-7: triage content/review/queue.yaml (4,552 items). W02-3 D7: confirm ち/つ → じ/ず is rendaku.
- O-9: review keyword drafts from content/authoring/keyword-review.csv (about 120 a week).
- W15: O-12 vendor accounts (2 h), O-13 domain (30 min), then the W06-4 and W06-7 set-up. All steps in docs/runbooks/staging.md; secrets list in apps/server/CLAUDE.md.

## Blockers and OPEN-Q
- (none)

## Changes for W11 (from the W10 retro)
- Red `main` comes first: find the cause and fix it before the next job starts. Never answer a failed speed test with a second try only.
- Every Tier A WP has its failing tests from the spec-tester and one reviewer pass, without exception.
- Still true: report results with and without an assumption about simulated learners; simulate small before building and in full before merging; start `dockerd` before briefing implementers.

## Last decisions
- O-15 (owner, 2026-12-31): learners write their own mnemonics, parts are shown, no authored set.
- W11 approval (owner, 2027-01-01, given before the plan was written): plan merged, all 12 OPEN-Q recommendations taken, all jobs to be built and merged one by one.
- ADR-0002 update (owner, 2026-12-31): accepted. The defaults stay: 5 new kanji a day, retention 0.90, launch set without readings and recognition.
- Usage tracking removed (owner, 2026-12-30): no usage figures, light, stop notices or daily limits. The owner decides when a session stops or hands over. Checkpoints, handoffs, sizes, tests and reviews stay. Usage figures in W00–W06 files are history only.
- Staging deferred to W15 (owner, 2026-12-30): the owner tests on their own computer until then; `deploy-staging.yml` runs only by hand. W15 gains W15-5 (staging go-live). Accepted risk: hosting problems show up later.
- Neon kept (owner, 2026-12-04): production needs always-on compute and 14-day PITR (backlog).
- W04 pins (owner): ts-fsrs 5.4.2 (FSRS-6; 6.x needs Node ≥ 24, repo is on 22); `enable_short_term=false`; synthetic learner and workload model rules in the W04-1…W04-3 files.
- Cloud sessions cannot push wp/ branches: each WP works on its session branch. GitHub release files are refused there (owner uploads, or bundle from a pinned commit).
- Local DB: `pnpm db:up`, `pnpm db:migrate`, `pnpm db:down`. In a cloud session, start Docker with `dockerd &` before the harness test.

## Flaky tests
- None open. Past causes: load timeouts in CI (30 s limits, turbo concurrency 2), tests that block their process for over 60 s, and the speed test of `selectItems` (fixed in W10-1).

## Merged earlier
- W00–W10: see docs/plan/roadmap.md.
