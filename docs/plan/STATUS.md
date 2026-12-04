# STATUS

Phase 1 · Week W05 (Server foundation) · in progress (W05-6, W05-1, W05-3, W05-2 and W05-4 merged, W05-5 in review) · Updated: W05-5 handoff (2026-12-04)
Light: 🟢 green at W05-5 start (weekly 51% on day 5 of the window, line 75%). Run /budget with /usage figures at the start and end of every session.

## Next step
- W05 planned (weeks/W05.md, wp/W05-1…6): 6 WPs, ≈15.5%, all 12 OPEN-Qs answered (recommendations taken). W05-6 merged (PR #47), W05-1 merged (PR #48). W05-3 merged (PR #49). W05-2 merged (PR #50). W05-4 merged (PR #51). W05-5 done, PR #52 open (merge on green CI). Next: `/retro W05` once PR #52 merges.
- Carried into Phase 1: the workload gate fails under the stub planner in all 30 runs (ADR-0002, accepted). Rerun `pnpm sim:facets` when the W09 planner lands; the CI gate stays report-only until then.

## Active WPs
- W05-5: done, PR #52 open (merge on green CI). Sonnet review: 0 must-fix; 3 should-fix fixed. Full 0.1.1 index: 1.4 s load, 208 MB heap. Server depends on `@kizuna/content`; `/ready` is 503 until the index loads.
- W05-4: merged (PR #51). Opus review x2: 0 must-fix; should-fix fixed. Migration 0007 adds `kizuna_worker`; set `WORKER_DATABASE_URL` and run `migrate:jobs` after `db:migrate`.
- W05-2: merged (PR #50).
- W05-3: merged (PR #49). Migration 0006 was edited before merge: reset local databases that applied it.
- W05-1: merged (PR #48).
- W05-6: merged (PR #47).
- Order: W05-6, W05-1 (day 1) · W05-3 (day 2) · W05-2 (day 3) · W05-4 (day 4) · W05-5 (day 5)

## Merged in W04 (all 6 WPs, plus hotfix and gate)
- W04-5 Gate 0 content (PR #38) · W04-6 sim snapshot (PR #39) · W04-1 memory domain (PR #40) · W04-2 synthetic learner (PR #41) · W04-3 workload gate (PR #42) · W04-4 facet report and ADR-0002 (PR #43) · CI hotfix (PR #44) · Gate 0 decision (PR #45)
- `release:build --strict` exits 0 on 0.1.1; ts-fsrs 5.4.2 per facet family; lightest sim run p50 17.66 / p90 32.97 min against a 10-min goal.

## Merged earlier
- W03 (7 WPs, PRs #27–#35): release 0.1, relations v1, feature tags, validation and diff, publish.
- W02 (6 WPs, PRs #19, #21–#25): JMdict subset, KanjiVG, Tatoeba, cross-checks, alignment, reading enrichment.
- W01 (7 WPs, PRs #9–#15): fetcher, kernel domain, normalisation, content schema, KANJIDIC2, KRADFILE, CI hygiene.

## Owner tasks
- O-6: re-verify licences at source (KANJIDIC2, KRADFILE, KanjiVG, JMdict, JmdictFurigana, Tatoeba, Unihan); before the dataset is used publicly.
- O-7: triage content/review/queue.yaml (4,552 items). W02-3 D7: confirm ち/つ → じ/ず is rendaku.
- O-9: review keyword drafts from content/authoring/keyword-review.csv (about 120 a week).
- Send /usage figures at the start and end of every session; note when the weekly window resets.
- Hosts: Tatoeba and Unicode allowed. GitHub release files stay refused in cloud sessions (owner uploads, or bundle from a pinned commit).

## Blockers
- (none)

## OPEN-Q
- (none)

## Last decisions
- W05-4 Q5 (owner, 2026-12-04): separate `kizuna_worker` role reads and updates the outbox and runs pg-boss; `kizuna_app` keeps INSERT on `kernel.outbox` only.
- W05-4 Q4 (owner, 2026-12-03): least privilege. Owner installs the `pgboss` schema at migrate time only; the worker runs relay and handlers as a non-owner role (became `kizuna_worker` under Q5).
- W05 approval (owner, 2026-12-03): plan approved; all 12 OPEN-Q recommendations taken (W05-1 Q1–Q2, W05-2 Q1, W05-3 Q1–Q4, W05-4 Q1–Q3, W05-5 Q1–Q2).
- W04 retro: calibration 0.67 (12 ÷ 18), ≈2.4% per M-eq; pooled W02–W04 ≈2.6% → capacity ≈23 M-eq. Schedule kept. Changes: merge only on green CI; `/budget` at session start and end.
- Gate 0 (owner, 2026-12-03): go. Workload gate measured later at W09 (development-plan §9 row 2); O-10 done by agent.
- O-10 (owner, 2026-12-03): delegated the 100-kanji spot check to Claude; 95 ok, 5 flagged (backlog). Recorded as an agent check, not a hand check.
- Hotfix PR #44 (2026-12-03): the CI workload step uses `pnpm -s`; main green again from 135a2de.
- O-11 (owner, 2026-12-02): ADR-0002 accepted. Launch set meaning, context, word_meaning; default new limit 5; flagged facets off. Gate 0 may pass with the workload gate failing, noted; rerun `pnpm sim:facets` when the W09 planner lands.
- W04-3 Q4–Q11 (owner): capacity = goal ÷ median latency weighted by the due mix; lessons spend budget (out of review time); catch-up grace = first 3 study days after a break ≥ 3 days; p50/p90 pooled over studied learner-days, nearest rank; at most one ground-truth lapse per trace per day; a word's first prompt per facet is a lesson; capacity keeps the median; CI gate report-only until the W04-4 ADR.
- W04-2 Q3–Q6 (owner): "I don't know" on typed answers only (MC always guesses); 85% is the overall study rate including 7-day breaks; difficulty shrinks stability, R = exp(−t / (s·e^(−d))); implementer's ground-truth defaults accepted as provisional, W04-4 sweeps them.
- W04-1 Q5–Q7 (owner): pin ts-fsrs 5.4.2 (FSRS-6; 6.x needs Node ≥ 24, repo is on 22); `enable_short_term=false`; lesson-day typed misses keep the next learning day, the 2-day step starts from the come-back day.
- W04-5 Q2 (owner): all 34 suggested core readings accepted, written as owner overrides (`content/overrides/gate0-q2.yaml`).
- W03 retro: calibration 0.80 over seven WPs (≈2.5% per M-eq); pooled with W02 ≈2.7; capacity ≈22 M-eq. Schedule kept.
- Keywords: drafted in Claude Code sessions, one `/draft-keywords` session per 120-kanji packet; no API key. KANJIDIC2 placeholders pass in 0.1.
- Sources are committed under content/sources/; a file over 50 MB gets a filtered subset with the upstream checksum pinned.
- Plan: docs/development-plan.md is the source for workflow; docs/architecture-design.md wins design conflicts.
- Cloud sessions cannot push wp/ branches: each WP works on its session branch.
- Local DB: `pnpm db:up`, `pnpm db:migrate`, `pnpm db:down`. In a cloud session, start Docker with `dockerd &` before the harness test.

## Flaky tests
- apps/pipeline `sources.test.ts` "no-app-to-app rule": spawns depcruise; timed out at 5 s in CI on main (6d8f6b8) and PR #52. Timeout raised to 30 s in PR #52. Second load-related timeout this week: cap turbo test concurrency in CI if a third appears.
- packages/sim `workload.test.ts` "simulateLearner invariants": timed out at 5 s in CI once W05-4 added parallel Testcontainers/pg-boss suites (fine locally, under 1 s). Timeout raised to 30 s on that describe in PR #51. Watch CI time; if it creeps up, cap turbo test concurrency in CI.
