# STATUS

Phase 1 · Week W07 (Memory module) in progress · Updated: W07-4 (2026-12-30)

## Next step
- Merge the W07-4 PR if it is still open, then start W07-5 (`/wp W07-5`), the last WP of the week; plan in docs/plan/weeks/W07.md.
- W06 done: all 8 WPs merged (PRs #55, #57–#63).
- Staging goes live in W15 (docs/runbooks/staging.md); until then the owner tests locally (docs/runbooks/local.md).
- Carried into Phase 1: the workload gate fails under the stub planner in all 30 runs (ADR-0002, accepted). Rerun `pnpm sim:facets` when the W09 planner lands; the CI gate stays report-only until then.

## Active WPs
- W07-1 to W07-3 merged (PRs #68, #69, #70). W07-4 built and reviewed, PR open (handoff in docs/plan/wp/W07-4.md). W07-5 is planned, not started.

## Handoff notes for W07
- Commands: `runCommand(deps, ctx, (tx, emit) => …)`; module functions take `UserTx` and return events for the caller to `emit` (pattern: `updateSettings` in packages/account). Events go in the `contracts` registry. Handlers: `defineHandler`, registered in `apps/server/src/compose.ts`.
- User-owned tables: create in a migration, call `kernel.enable_user_rls('<schema>.<table>')`, grant `kizuna_app` explicitly, take `UserTx`, add every method to `isolationRegistry`.
- Memory domain (W04-1): `startTrace`, `applyAnswer`, `scheduleTyped`, `traceStage` are pure and tested; time and learning days are injected. `kernel.engine_version_set` exists (uuid ID).
- `recordReviews` and `startTraces` (W07-2) save answers and start traces. A late typed answer rebuilds its trace (W07-3). `getSnapshot` and `kanjiMastery` (W07-4) read the learner's state.
- `memory` may import only `kernel` and `content`; W08-3 passes retention and learning days in from `account`.
- Auth: `requireUser(ctx)` gives `ctx.userId` and `ctx.tz`. `GET /v1/me` and `PATCH /v1/me/settings` are live.

## Owner tasks
- Try sign-in on your own computer (docs/runbooks/local.md): the W06 hand test.
- O-6: re-verify licences at source (KANJIDIC2, KRADFILE, KanjiVG, JMdict, JmdictFurigana, Tatoeba, Unihan); before the dataset is used publicly.
- O-7: triage content/review/queue.yaml (4,552 items). W02-3 D7: confirm ち/つ → じ/ず is rendaku.
- O-9: review keyword drafts from content/authoring/keyword-review.csv (about 120 a week).
- O-14 (W08): a real session on your own computer, 5 notes.
- W15: O-12 vendor accounts (2 h), O-13 domain (30 min), then the W06-4 and W06-7 set-up. All steps in docs/runbooks/staging.md; secrets list in apps/server/CLAUDE.md.
- Optional: approve adding `dockerd &` to the cloud environment's setup script (backlog W00-6).

## Blockers
- (none)

## OPEN-Q
- (none)

## Changes for W07 (from the W06 retro)
- Check `verify` is green on `main` before merging; start `dockerd` before briefing implementers.

## Last decisions
- Usage tracking removed (owner, 2026-12-30): no usage figures, light, stop notices or daily limits. The owner decides when a session stops or hands over. Checkpoints, handoffs, sizes, tests and reviews stay. Usage figures in W00–W06 files are history only.
- W07 approval (owner, 2026-12-30): plan approved; all 15 OPEN-Q recommendations taken (details in the W07 WP files).
- Staging deferred to W15 (owner, 2026-12-30): the owner tests on their own computer until then; `deploy-staging.yml` runs only by hand. W15 gains W15-5 (staging go-live). Accepted risk: hosting problems show up later.
- W06-1 (2026-12-04): Better Auth 1.7.29 pinned; `TRUST_PROXY` trusts one hop; `user_settings` keyed to `identity.user` with ON DELETE CASCADE. Handoff in docs/plan/wp/W06-1.md.
- W06-2 OPEN-Qs (owner, 2026-12-04): Q5 retention [0.80, 0.95] to match memory; Q6 very large east moves skip dates (zero-length day, `skipped: true`); Q7 first schedule entry covers earlier instants; Q8 a second change in one learning day replaces the pending entry (W06-5 must allow updating a pending row).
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
- W06 (8 WPs, PRs #55, #57–#63): identity rules, web shell, auth, settings, staging deploy code, onboarding.
- W05 (6 WPs, PRs #47–#52): boundary rules, contracts, persistence rails, server, outbox and worker, content runtime.
- W00–W04: see docs/plan/roadmap.md.
