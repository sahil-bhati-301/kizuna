# STATUS

Phase 1 · Week W08 (Walking skeleton) in progress, 5 of 6 WPs done · Updated: W08-4 (2026-12-31)

## Next step
- W08-5 next, the last of W08. The owner asked for the rest of W08 one WP after another in one thread, each merged when its checks pass (2026-12-31). Plan: docs/plan/weeks/W08.md.
- Order: W08-1 → W08-2 → W08-3 → W08-6 → W08-4 → W08-5.
- W07 done: all 5 WPs merged (PRs #68–#72). Retro in docs/plan/weeks/W07.md.
- Staging goes live in W15 (docs/runbooks/staging.md); until then the owner tests locally (docs/runbooks/local.md).
- Carried into Phase 1: the workload gate fails under the stub planner in all 30 runs (ADR-0002, accepted). Rerun `pnpm sim:facets` when the W09 planner lands; the CI gate stays report-only until then.

## Active WPs
- (none)

## Handoff notes for W08
- Commands: `runCommand(deps, ctx, (tx, emit) => …)`; module functions take `UserTx` and return events for the caller to `emit` (pattern: `updateSettings` in packages/account). Events go in the `contracts` registry. Handlers: `defineHandler`, registered in `apps/server/src/compose.ts`.
- User-owned tables: create in a migration, call `kernel.enable_user_rls('<schema>.<table>')`, grant `kizuna_app` explicitly, take `UserTx`, add every method to `isolationRegistry`. Next migration number: 0014.
- Routes: add to the `contracts` table, run its `openapi` script, then add the handler in `createHandlers`.
- `memory`: `startTraces`, `recordReviews`, `getSnapshot`. Lock order in `recordReviews`: engine version set, traces by ID, keys ascending. Check IDs and dates before calling; a trace ID that is not a UUID fails the whole batch.
- `drills/grading` (W08-1): `grade(key, response)`; what W08-2 and W08-4 need is in the W08-1 Handoff.
- `drills` sessions (W08-3): `startSession`, `getSession`, `sessionRepo`; and `submitAnswers`, `completeSession` (W08-6); The session screen is in apps/web `features/session` (W08-4).
- `drills` may import `memory`, `content` and `kernel`, not `account`; `apps/server` passes in retention, goal, daily limit and learning days.
- Auth: `requireUser(ctx)` gives `ctx.userId` and `ctx.tz`.

## Owner tasks
- O-14 (end of W08): a real session on your own computer, 5 notes. Start by signing in (the W06 hand test).
- O-6: re-verify licences at source (KANJIDIC2, KRADFILE, KanjiVG, JMdict, JmdictFurigana, Tatoeba, Unihan); before the dataset is used publicly.
- O-7: triage content/review/queue.yaml (4,552 items). W02-3 D7: confirm ち/つ → じ/ず is rendaku.
- O-9: review keyword drafts from content/authoring/keyword-review.csv (about 120 a week).
- W15: O-12 vendor accounts (2 h), O-13 domain (30 min), then the W06-4 and W06-7 set-up. All steps in docs/runbooks/staging.md; secrets list in apps/server/CLAUDE.md.
- Optional: approve adding `dockerd &` to the cloud environment's setup script (backlog W00-6).

## Blockers
- (none)

## OPEN-Q
- (none)

## Changes for W08 (from the W07 retro)
- Each Tier A WP gets its own session. Before closing a week, check a finished module from its next user's side.
- Still true: `verify` green on `main` before merging; start `dockerd` before briefing implementers.

## Last decisions
- W08 approval (owner, 2026-12-31): plan approved; all 12 OPEN-Q recommendations taken (details in the W08 WP files).
- Usage tracking removed (owner, 2026-12-30): no usage figures, light, stop notices or daily limits. The owner decides when a session stops or hands over. Checkpoints, handoffs, sizes, tests and reviews stay. Usage figures in W00–W06 files are history only.
- W07 approval (owner, 2026-12-30): plan approved; all 15 OPEN-Q recommendations taken (details in the W07 WP files).
- Staging deferred to W15 (owner, 2026-12-30): the owner tests on their own computer until then; `deploy-staging.yml` runs only by hand. W15 gains W15-5 (staging go-live). Accepted risk: hosting problems show up later.
- W06 approval (owner, 2026-12-04): plan approved; all 16 OPEN-Q recommendations taken (Tier A: W06-2 Q1–Q4, W06-1 Q1–Q3). Neon kept after a fresh check: staging on the free plan; production needs always-on compute and 14-day PITR (backlog).
- O-11 (owner, 2026-12-02): ADR-0002 accepted. Launch set meaning, context, word_meaning; default new limit 5; flagged facets off.
- W04 pins (owner): ts-fsrs 5.4.2 (FSRS-6; 6.x needs Node ≥ 24, repo is on 22); `enable_short_term=false`; synthetic learner and workload model rules in the W04-1…W04-3 files.
- Keywords: drafted in Claude Code sessions, one `/draft-keywords` session per 120-kanji packet; no API key. KANJIDIC2 placeholders pass in 0.1.
- Plan: docs/development-plan.md is the source for workflow; docs/architecture-design.md wins design conflicts.
- Cloud sessions cannot push wp/ branches: each WP works on its session branch. GitHub release files are refused there (owner uploads, or bundle from a pinned commit).
- Local DB: `pnpm db:up`, `pnpm db:migrate`, `pnpm db:down`. In a cloud session, start Docker with `dockerd &` before the harness test.

## Flaky tests
- Load timeouts under CI: sim `workload.test.ts` and pipeline `sources.test.ts` have 30 s timeouts (PRs #51, #52); turbo concurrency is capped at 2 (W06-4). None open.

## Merged earlier
- W07 (5 WPs, PRs #68–#72): memory schema, answers saved once, replay, uncertainty and mastery, property tests.
- W06 (8 WPs, PRs #55, #57–#63): identity rules, web shell, auth, settings, staging deploy code, onboarding.
- W00–W05: see docs/plan/roadmap.md.
