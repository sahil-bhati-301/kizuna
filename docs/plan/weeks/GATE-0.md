# Gate 0: Foundations and content

Date: 2026-12-02 · Reviewer: /gate 0 · Sources: arch §12 Phase 0, development-plan §7.2 (W04 row), §9 row 2
Owner instruction (O-11): ADR-0002 accepted; pass Gate 0 with a note that the workload gate fails under the stub planner and is rerun when the W09 planner lands.

Update 2026-12-03 (later): owner delegated O-10 to Claude; hotfix PR #44 fixes main CI. Earlier re-review 2026-12-03: no change. The spot-check sheet still has 0 of 100 rows filled on any branch, and `verify` is still red on main (latest run on cde0b0d). The verdict stands.

## Owner decision
**Go**, 2026-12-03. PRs #43 (W04-4) and #44 (CI hotfix) merged. Phase 1 (W05) may start.

## Exit criteria

| # | Criterion (arch §12 Phase 0) | Verdict | Evidence |
|---|---|---|---|
| 1 | The release builds deterministically in CI | **pass** | `release-determinism` job green on main ([run 46825927016](https://github.com/sahil-bhati-301/kizuna/actions/runs/46825927016)); 0.1.1 fingerprint committed (W04-5, PR #38) |
| 2 | All 2,136 Jōyō kanji pass validation | **pass** | `release:build --strict` exits 0 (W04-5, PR #38); 34 core readings as owner overrides in `content/overrides/gate0-q2.yaml` |
| 3 | 100 random kanji spot-checked by hand | **pass (by agent, owner delegated)** | `content/review/spot-check-0.1.1.csv`: 95 ok, 5 flagged (潰, 栃, 茨, 頰, 餌). Checked by Claude on 2026-12-03 at the owner's request, not by a human; flags go to backlog.md. None is a validation failure. |

## Phase 0 deliverables that are not exit criteria

| Item | State | Evidence |
|---|---|---|
| Monorepo CI (lint, typecheck, tests, boundaries) | **red on main** | `verify` job fails since the W04-3 merge ([run 46825927016](https://github.com/sahil-bhati-301/kizuna/actions/runs/46825927016)): the workload step pipes `pnpm sim:workload` to a JSON file, and pnpm's `> kizuna@ …` banner makes it invalid JSON. Not a test failure; local `pnpm verify` is green (879 tests). Fix: `pnpm -s` in `.github/workflows` (one line, `/hotfix`). |
| Content pipeline, relations v1, feature tags, release 0.1 | done | W01–W03 PRs listed in STATUS.md |
| `packages/sim` skeleton and workload model | done | W04-2 (PR #41), W04-3 (PR #42) |
| Launch facet set decided | done | ADR-0002 accepted (O-11): meaning, context, word_meaning; new limit 5; flagged facets off |
| Workload gate passes | **measured later (W09)** | Fails in all 30 runs (`docs/plan/reports/W04-facet-experiment.md`). The stub planner does not cap reviews; development-plan §9 row 2 already schedules the rerun with the real planner at W09. CI gate stays report-only until then. Owner accepted this note. |

## Recommendation

**Go once hotfix PR #44 merges** (O-10 now done by agent; main CI fixed in #44). Original note: no-go until two small items closed. The owner's note covers the workload gate, which is fine: it is a measured-later item by design (§9 row 2). It does not cover:

1. **O-10 is not done.** The hand spot-check is an exit criterion and is not data-gated, so it blocks Phase 1 (development-plan §7.6: a gate slips, it is never skipped). About 2 h of owner time: fill `ok`/`note` for the 100 rows, then re-run `/gate 0` or mark this row pass.
2. **CI is red on main.** Phase 1 should not start on a red main. One-line `/hotfix`; no code change.

When both close, all criteria pass and Phase 1 (W05) can start.

## ADRs needed for Phase 1
- Revisit ADR-0002 at W09: rerun `pnpm sim:facets` with the real planner; accept, amend or supersede.
- Default desired retention 0.85 vs 0.90 (arch §14 item 4): decide with the W09 rerun (backlog).
- Any Phase 1 ADRs already named in the W05–W08 plans (planner policy, auth/session) when those weeks are planned.

## Capacity re-calibration (development-plan §2.7)
- W04 ran from 26% to 40% weekly for about 5 M-eq of WPs (three Tier A M, one B/M, one C/S, plus W04-6) ≈ 2.8% per M-eq. That gives a capacity of ≈ 21 M-eq a week (60 ÷ 2.8), in line with W03 (≈ 22, range 18–26).
- Action: **keep the schedule** (≥ 8 M a week). Phase 1 is mostly Tier B/C, which costs less per WP; plan to ≈ 20 M-eq and keep the surplus as reserve.
- Data gap: many budget-log rows are `?` (sessions without `/budget`). Run `/budget` at the start and end of every session so the W05 retro has clean numbers.
