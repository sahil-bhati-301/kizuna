# STATUS

Phase 1 · Week W10 (Curriculum and lessons): all 7 WPs done · Updated: W10-6 (2027-01-01)

## Next step
- Next: the W10 review (/retro W10) and the W11 plan (/plan-week W11). The owner has not asked for either yet: wait for it.
- The workload gate passes on all three parts since W10-2 (95% within time, recall 88%, 387 kanji) and **blocks CI**. The brake went from 45% to 35% for it, which costs about 13% of the new kanji. Without the assumption of ADR-0003 recall is 75%. Figures: docs/plan/adr/ADR-0002-launch-facet-set.md, last update.
- Staging goes live in W15 (docs/runbooks/staging.md); until then the owner tests locally (docs/runbooks/local.md).

## Active WPs
- (none)

## Handoff notes for W10
- Commands: `runCommand(deps, ctx, (tx, emit) => …)`; module functions take `UserTx` and return events for the caller to `emit` (pattern: `updateSettings` in packages/account). Events go in the `contracts` registry. Handlers: `defineHandler`, registered in `apps/server/src/compose.ts`.
- User-owned tables: create in a migration, call `kernel.enable_user_rls('<schema>.<table>')`, grant `kizuna_app` explicitly, take `UserTx`, add every method to `isolationRegistry`. Next migration number: 0016.
- Routes: add to the `contracts` table, run its `openapi` script, then add the handler in `createHandlers`.
- `memory`: `startTraces`, `recordReviews`, `getSnapshot`, `getAnswerSpeeds`. Lock order in `recordReviews`: engine version set, traces by ID, keys ascending. Check IDs and dates before calling; a trace ID that is not a UUID fails the whole batch.
- `drills`: `selectItems` (pure, `domain/select.ts`), `planSession` (pure, `domain/planner.ts`), `sequence` (pure, `domain/sequence.ts`), `startSession`, `getSession`, `submitAnswers`, `completeSession`; `grade` in `drills/grading`. Session screen: apps/web `features/session`; the reducer puts a miss back. Browser test: apps/web/e2e/session.spec.ts.
- `drills` may import `memory`, `content` and `kernel`, not `account`; `apps/server` passes in retention, goal, daily limit and learning days.
- Planner: `PLANNER_VERSION` is `planner-8`; golden plans change only with a new version. A failed property test prints how to repeat it (packages/drills/CLAUDE.md). The simulated learners' values are fixed; a change needs an ADR.
- Word card (W10-7): `buildWordCard`, `PlannedItem.wordCard` on one item of a new word, `WORD_CARD_SECONDS`; words are offered since W10-2.
- New kanji (W10-1): `defaultTrack`, `offerNew`; `lesson` on each new item of a session, for the lesson screen. After a change of the track run `pnpm sim:snapshot`.
- Words (W10-2): `curriculumWords`, `waitingWords`, `offerWords`, `isCurriculumWord` (for `kanjiMastery`); turns in `selectItems`; `wordsStarted` in the summary.
- Kanji details (W10-4): `useKanjiDetail(kanji)` in apps/web `shared/content`, from the files of `pnpm content:load`; `GET /v1/content/release`. Null details are normal; show `credits` with the data.
- Lesson screen (W10-3): `features/kanji` in apps/web; late files must move nothing on the card (apps/web/CLAUDE.md, "Lesson card").
- Skipping a kanji (W10-6): `markKnown`, `startTraces` with `source: 'self_report'`, `SnapshotTrace.source`, `skippedBy`, `itemActionRoute`. Further item actions (W13-3) go on the same route.
- Teaching again (W10-5): `SnapshotTrace.missedDays`, reason `RETEACH`, `RETEACH_AFTER_DAYS`; the card is a `lesson` exposure. Report the gate with and without `--reteach 0`.
- Auth: `requireUser(ctx)` gives `ctx.userId` and `ctx.tz`.

## Owner tasks
- O-14: a real session on your own computer, 5 notes, starting with sign-in. Needs Docker Desktop first. Include the lesson screen for lessons 1 to 3 (docs/runbooks/local.md). Next: O-16 (W11), device and keyboard checklist.
- O-6: re-verify licences at source (KANJIDIC2, KRADFILE, KanjiVG, JMdict, JmdictFurigana, Tatoeba, Unihan); before the dataset is used publicly.
- O-7: triage content/review/queue.yaml (4,552 items). W02-3 D7: confirm ち/つ → じ/ず is rendaku.
- O-9: review keyword drafts from content/authoring/keyword-review.csv (about 120 a week).
- W15: O-12 vendor accounts (2 h), O-13 domain (30 min), then the W06-4 and W06-7 set-up. All steps in docs/runbooks/staging.md; secrets list in apps/server/CLAUDE.md.
- Optional: approve adding `dockerd &` to the cloud environment's setup script (backlog W00-6).

## Blockers
- (none)

## OPEN-Q
- (none)

## Changes for W10 (from the W09 retro)
- When a result rests on an assumption about simulated learners, report it with and without that assumption.
- Run the simulation small (20 to 40 learners) before a rule is built, and in full before it is merged.
- Still true: in Tier A WPs the spec-tester writes the failing tests first; `verify` green on `main` before merging; start `dockerd` before briefing implementers.

## Last decisions
- W10 approval (owner, 2026-12-31, given before the plan was written): plan merged, all 13 OPEN-Q recommendations taken. O-15: learners write their own mnemonics, parts are shown, no authored set.
- ADR-0002 update (owner, 2026-12-31): accepted. The defaults stay: 5 new kanji a day, retention 0.90, launch set without readings and recognition.
- Usage tracking removed (owner, 2026-12-30): no usage figures, light, stop notices or daily limits. The owner decides when a session stops or hands over. Checkpoints, handoffs, sizes, tests and reviews stay. Usage figures in W00–W06 files are history only.
- Staging deferred to W15 (owner, 2026-12-30): the owner tests on their own computer until then; `deploy-staging.yml` runs only by hand. W15 gains W15-5 (staging go-live). Accepted risk: hosting problems show up later.
- Neon kept (owner, 2026-12-04): production needs always-on compute and 14-day PITR (backlog).
- W04 pins (owner): ts-fsrs 5.4.2 (FSRS-6; 6.x needs Node ≥ 24, repo is on 22); `enable_short_term=false`; synthetic learner and workload model rules in the W04-1…W04-3 files.
- Keywords: drafted in Claude Code sessions, one `/draft-keywords` session per 120-kanji packet; no API key. KANJIDIC2 placeholders pass in 0.1.
- Plan: docs/development-plan.md is the source for workflow; docs/architecture-design.md wins design conflicts.
- Cloud sessions cannot push wp/ branches: each WP works on its session branch. GitHub release files are refused there (owner uploads, or bundle from a pinned commit).
- Local DB: `pnpm db:up`, `pnpm db:migrate`, `pnpm db:down`. In a cloud session, start Docker with `dockerd &` before the harness test.

## Flaky tests
- Load timeouts under CI: sim `workload.test.ts` and pipeline `sources.test.ts` have 30 s timeouts (PRs #51, #52); turbo concurrency is capped at 2 (W06-4).
- `sim` `recall-gate.test.ts`: on a slow machine it blocked its process for over 60 s (Vitest's `onTaskUpdate` timeout, no failed test). Fixed in W09-5: it pauses after each learner. None open.

## Merged earlier
- W00–W09: see docs/plan/roadmap.md.
