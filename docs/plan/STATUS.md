# STATUS

Phase 1 · Week W09 (Planner v1): all 6 WPs done, retro open · Updated: W09-4 (2026-12-31)

## Next step
- Next: the W09 retro and the W10 plan, when the owner asks. Decide there on a small rule for stuck items (backlog, W09-4).
- W09-4 done: the simulation uses the app's own planner. The workload gate still **fails**, now only on recall: 94.5% to 97% of learners stay within their time and meet about 655 kanji, but recall is 65% (needs 80%), because about 1.5% of items get stuck and are missed every day. Without them: 88%. CI stays report-only. The brake stays at 45%.
- W09-3 done: random learners check every rule of a plan, and six golden plans change only with a new `PLANNER_VERSION`. How to repeat a failure: packages/drills/CLAUDE.md.
- W09-2 done: a session follows `order` (`sequence` in `drills`): easy reviews at both ends, related questions 5 apart, a new kanji's typed question about five after its choice. `planner-3`.
- W09-5 done: a known kanji missed and asked again in the same session counts once; the repeat is saved as practice (`counts_for_scheduling = false`). Read typed or choice from `mode`, never from that flag.
- W09-1 done: due dates start at the next learning day, plans use the learner's own speed, and new kanji stop when the coming week is full (45% of the daily goal).
- The owner lets every W09 WP merge without asking once its checks pass (2026-12-31).
- W09-6 done: the simulated learners now recall 86.1% of due reviews (before: 29.5%). Their values are fixed; a change needs an ADR.
- W08 done: all 6 WPs merged (PRs #75–#80). Retro in docs/plan/weeks/W08.md.
- Staging goes live in W15 (docs/runbooks/staging.md); until then the owner tests locally (docs/runbooks/local.md).

## Active WPs
- (none)

## Handoff notes for W09
- Commands: `runCommand(deps, ctx, (tx, emit) => …)`; module functions take `UserTx` and return events for the caller to `emit` (pattern: `updateSettings` in packages/account). Events go in the `contracts` registry. Handlers: `defineHandler`, registered in `apps/server/src/compose.ts`.
- User-owned tables: create in a migration, call `kernel.enable_user_rls('<schema>.<table>')`, grant `kizuna_app` explicitly, take `UserTx`, add every method to `isolationRegistry`. Next migration number: 0015.
- Routes: add to the `contracts` table, run its `openapi` script, then add the handler in `createHandlers`.
- `memory`: `startTraces`, `recordReviews`, `getSnapshot`, `getAnswerSpeeds`. Lock order in `recordReviews`: engine version set, traces by ID, keys ascending. Check IDs and dates before calling; a trace ID that is not a UUID fails the whole batch.
- `drills`: `selectItems` (pure, `domain/select.ts`), `planSession` (pure, `domain/planner.ts`), `sequence` (pure, `domain/sequence.ts`), `startSession`, `getSession`, `submitAnswers`, `completeSession`; `grade` in `drills/grading`. Session screen: apps/web `features/session`; the reducer puts a miss back. Browser test: apps/web/e2e/session.spec.ts.
- `drills` may import `memory`, `content` and `kernel`, not `account`; `apps/server` passes in retention, goal, daily limit and learning days.
- Auth: `requireUser(ctx)` gives `ctx.userId` and `ctx.tz`.

## Owner tasks
- O-14: a real session on your own computer, 5 notes, starting with sign-in. Needs Docker Desktop first. Next: O-15 (W10), decide on mnemonics at launch.
- O-6: re-verify licences at source (KANJIDIC2, KRADFILE, KanjiVG, JMdict, JmdictFurigana, Tatoeba, Unihan); before the dataset is used publicly.
- O-7: triage content/review/queue.yaml (4,552 items). W02-3 D7: confirm ち/つ → じ/ず is rendaku.
- O-9: review keyword drafts from content/authoring/keyword-review.csv (about 120 a week).
- W15: O-12 vendor accounts (2 h), O-13 domain (30 min), then the W06-4 and W06-7 set-up. All steps in docs/runbooks/staging.md; secrets list in apps/server/CLAUDE.md.
- Optional: approve adding `dockerd &` to the cloud environment's setup script (backlog W00-6).

## Blockers
- (none)

## OPEN-Q
- (none)

## Changes for W09 (from the W08 retro)
- In Tier A WPs the spec-tester writes the failing tests before any code. Judge a planner change by the simulation's numbers as well as by its tests.
- Still true: `verify` green on `main` before merging; start `dockerd` before briefing implementers.

## Last decisions
- ADR-0002 update (owner, 2026-12-31): accepted. The defaults stay: 5 new kanji a day, retention 0.90, launch set without readings and recognition.
- W09 and W08 approvals (owner, 2026-12-31): plans approved; all OPEN-Q recommendations taken (10 and 12; details in the WP files).
- Usage tracking removed (owner, 2026-12-30): no usage figures, light, stop notices or daily limits. The owner decides when a session stops or hands over. Checkpoints, handoffs, sizes, tests and reviews stay. Usage figures in W00–W06 files are history only.
- Staging deferred to W15 (owner, 2026-12-30): the owner tests on their own computer until then; `deploy-staging.yml` runs only by hand. W15 gains W15-5 (staging go-live). Accepted risk: hosting problems show up later.
- W06 approval (owner, 2026-12-04): Neon kept after a fresh check: staging on the free plan; production needs always-on compute and 14-day PITR (backlog).
- O-11 (owner, 2026-12-02): ADR-0002 accepted. Launch set meaning, context, word_meaning; default new limit 5; flagged facets off.
- W04 pins (owner): ts-fsrs 5.4.2 (FSRS-6; 6.x needs Node ≥ 24, repo is on 22); `enable_short_term=false`; synthetic learner and workload model rules in the W04-1…W04-3 files.
- Keywords: drafted in Claude Code sessions, one `/draft-keywords` session per 120-kanji packet; no API key. KANJIDIC2 placeholders pass in 0.1.
- Plan: docs/development-plan.md is the source for workflow; docs/architecture-design.md wins design conflicts.
- Cloud sessions cannot push wp/ branches: each WP works on its session branch. GitHub release files are refused there (owner uploads, or bundle from a pinned commit).
- Local DB: `pnpm db:up`, `pnpm db:migrate`, `pnpm db:down`. In a cloud session, start Docker with `dockerd &` before the harness test.

## Flaky tests
- Load timeouts under CI: sim `workload.test.ts` and pipeline `sources.test.ts` have 30 s timeouts (PRs #51, #52); turbo concurrency is capped at 2 (W06-4).
- `sim` `recall-gate.test.ts`: on a slow machine it blocked its process for over 60 s (Vitest's `onTaskUpdate` timeout, no failed test). Fixed in W09-5: it pauses after each learner. None open.

## Merged earlier
- W08 (6 WPs, PRs #75–#80): grading, exercises, planner v0, answers, session screen, browser test.
- W07 (5 WPs, PRs #68–#72): memory schema, answers saved once, replay, uncertainty and mastery, property tests.
- W06 (8 WPs, PRs #55, #57–#63): identity rules, web shell, auth, settings, staging deploy code, onboarding.
- W00–W05: see docs/plan/roadmap.md.
