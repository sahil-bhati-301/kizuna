# STATUS

Phase 1 · Week W06 (Accounts, web shell, staging) in progress · Updated: W06-7 PR (2026-12-07)
Light: 🟢 green (weekly 1% on window day 1, line 15%; 5h 3%; 2026-12-07 session start). Run /budget with /usage figures at the start and end of every session.

## Next step
- W06-7 PR #62 open (verify green, 1368 tests). W06-6 merged (PR #61). Next session: `/wp W06-8`. Staging goes live once the owner finishes the W06-7 setup steps (docs/runbooks/staging.md). Start `dockerd` before briefing implementers. Owner: send /usage at the start and end of every session.
- O-12 and O-13 are needed by W06 day 3; the secrets list is in the W06 owner tasks.
- W05 done: all 6 WPs merged (PRs #47–#52). Calibration 0.52 (8 ÷ 15.5), ≈1.5% per M-eq; pooled W02–W05 ≈2.3% → capacity ≈26 M-eq (range 22–30). Plan W06 against 23 until a second week confirms. W06 is half Tier A (W06-1, W06-2), so keep one Tier A WP per session.
- Carried into Phase 1: the workload gate fails under the stub planner in all 30 runs (ADR-0002, accepted). Rerun `pnpm sim:facets` when the W09 planner lands; the CI gate stays report-only until then.

## Active WPs
- W06-7: PR #62 open, awaiting CI and merge; AC5 (owner sign-in on staging) pending owner setup.
- W06-6 merged (PR #61).
- W06-4 merged (PR #60). First deploy needs the owner's Fly app, region, Fly secrets and 5 GitHub secrets (see W06-4 Handoff).
- W06 planned next: W06-8 (onboarding flag; added 2026-12-07 from W06-6 Q2).

## Handoff notes for W06
- Server: fill the `requireUser(ctx)` seam in `apps/server/src/ctx.ts` and call `setRequestUser` so logs get `userHash`. Register event handlers in `apps/server/src/compose.ts` with `defineHandler`; commands use `runCommand`.
- Database: `pnpm db:migrate`, then `pnpm --filter @kizuna/server migrate:jobs` (installs pg-boss), and set `WORKER_DATABASE_URL`. `pnpm db:roles` sets the `kizuna_app`, `kizuna_worker` and `kizuna_auth` passwords (W06-4); `db:migrate` chains `migrate:jobs`.
- Web (W06-3): build with `pnpm exec turbo run build --filter=@kizuna/web`; `buildOpenApiDocument` is at `@kizuna/contracts/openapi`. `/ready` is 503 until the content index loads and its 200 body carries the release `semver`.
- Auth (W06-1): W06-4 sets the `kizuna_auth` password (`setAuthRolePassword`) and stores the auth secrets (list in apps/server/CLAUDE.md); W06-6 sends the browser `timezone` in the sign-in start body. See the W06-1 Handoff.
- Me/settings (W06-5): `GET /v1/me`, `PATCH /v1/me/settings` (also takes `timezone`, `dayStartHour`; returns `pendingSchedule`). App role reads `identity.user` only through the `identity.user_profile` view. W06-6 sends goal and timezone in one PATCH.
- User-owned tables: create in a migration, call `kernel.enable_user_rls('<schema>.<table>')`, take `UserTx`, and add every method to `isolationRegistry`.

## Owner tasks
- W06-7 setup: Vercel project (staging-only), 3 Vercel GitHub secrets, `STAGING_API_ORIGIN` and `STAGING_URL` in the `staging` environment, R2 bucket and token, Google redirect URI, upload release 0.1, then sign in on staging and record it on PR #62. Steps in docs/runbooks/staging.md.
- W06-4 setup (after O-12): create the Fly app, pick its region in `apps/server/fly.toml`, `fly secrets set` (list in apps/server/CLAUDE.md), add the 5 GitHub secrets and a `staging` environment, load the content release once.
- O-12: vendor accounts and secrets (hosting, Neon, Cloudflare, Google OAuth client, Resend, Sentry, PostHog; 2 h). Needed by W06 day 3.
- O-13: domain and DNS (30 min). Needed by W06 day 3.
- O-6: re-verify licences at source (KANJIDIC2, KRADFILE, KanjiVG, JMdict, JmdictFurigana, Tatoeba, Unihan); before the dataset is used publicly.
- O-7: triage content/review/queue.yaml (4,552 items). W02-3 D7: confirm ち/つ → じ/ず is rendaku.
- O-9: review keyword drafts from content/authoring/keyword-review.csv (about 120 a week).
- Optional: approve adding `dockerd &` to the cloud environment's setup script (backlog W00-6); it removes a manual step and stops implementers skipping Docker tests.
- Send /usage figures at the start and end of every session.
- Hosts: Tatoeba and Unicode allowed. GitHub release files stay refused in cloud sessions (owner uploads, or bundle from a pinned commit).

## Blockers
- (none)

## OPEN-Q
- (none)

## Changes for W06 (from the W05 retro)
- Before merging, check `verify` is green on `main` as well as on the branch; cap turbo test concurrency in CI (two load timeouts this week).
- Start `dockerd` before briefing any implementer or spec-tester so Docker tests run in the first pass.

## Last decisions
- W06-6 Q2 (owner, 2026-12-07): add `onboarded_at` properly; planned as W06-8 (B/S, 1.5%). The web's `settings.ui.onboarded` stopgap is migrated and removed there.
- W06-1 Q5 (owner, 2026-12-04): `kizuna_auth` gets INSERT on `identity.user_settings` (under RLS) and on `kernel.outbox`, so sign-up is one transaction.
- W06-1 (2026-12-04): Better Auth 1.7.29 pinned; `TRUST_PROXY` trusts one hop; `user_settings` keyed to `identity.user` with ON DELETE CASCADE. Handoff in docs/plan/wp/W06-1.md.
- W06-2 OPEN-Qs (owner, 2026-12-04): Q5 retention [0.80, 0.95] to match memory; Q6 very large east moves skip dates (zero-length day, `skipped: true`); Q7 first schedule entry covers earlier instants; Q8 a second change in one learning day replaces the pending entry (W06-5 must allow updating a pending row).
- W06 approval (owner, 2026-12-04): plan approved; all 16 OPEN-Q recommendations taken (Tier A: W06-2 Q1–Q4, W06-1 Q1–Q3). Neon kept after a fresh check: staging on the free plan; production needs always-on compute and 14-day PITR (backlog).
- W05 approval (owner, 2026-12-03): plan approved; all 12 OPEN-Q recommendations taken. W05-4 Q4–Q5 (owner): the owner installs `pgboss` at migrate time; a separate `kizuna_worker` role runs the relay and handlers; `kizuna_app` keeps INSERT on `kernel.outbox` only.
- Gate 0 (owner, 2026-12-03): go. O-10 delegated to Claude (95 of 100 ok, 5 flagged in backlog; recorded as an agent check).
- O-11 (owner, 2026-12-02): ADR-0002 accepted. Launch set meaning, context, word_meaning; default new limit 5; flagged facets off.
- W04 pins (owner): ts-fsrs 5.4.2 (FSRS-6; 6.x needs Node ≥ 24, repo is on 22); `enable_short_term=false`; synthetic learner and workload model rules in the W04-1…W04-3 files.
- Keywords: drafted in Claude Code sessions, one `/draft-keywords` session per 120-kanji packet; no API key. KANJIDIC2 placeholders pass in 0.1.
- Sources are committed under content/sources/; a file over 50 MB gets a filtered subset with the upstream checksum pinned.
- Plan: docs/development-plan.md is the source for workflow; docs/architecture-design.md wins design conflicts.
- Cloud sessions cannot push wp/ branches: each WP works on its session branch.
- Local DB: `pnpm db:up`, `pnpm db:migrate`, `pnpm db:down`. In a cloud session, start Docker with `dockerd &` before the harness test.

## Flaky tests
- packages/sim `workload.test.ts` "simulateLearner invariants": timed out at 5 s in CI under parallel Testcontainers/pg-boss suites; timeout 30 s (PR #51).
- apps/pipeline `sources.test.ts` "no-app-to-app rule": depcruise child process timed out at 5 s in CI, red on `main` from PR #51; timeout 30 s (PR #52). A third load timeout means cap turbo test concurrency in CI.

- apps/web `sign-in-form` "resend is disabled for 60 s": flaky under CI load (clock followed real time); fixed in PR #62 with a manual fake clock.

## Merged earlier
- W05 (6 WPs, PRs #47–#52): boundary rules, contracts, persistence rails, server, outbox and worker, content runtime.
- W04 (6 WPs, PRs #38–#43; hotfix #44; Gate 0 #45): scheduler core, sim, workload gate, ADR-0002.
- W03 (7 WPs, PRs #27–#35), W02 (6 WPs, PRs #19, #21–#25), W01 (7 WPs, PRs #9–#15).
