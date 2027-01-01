# Roadmap

Legend: 🔄 in progress · ⏸ paused · [x] done · [ ] not started. One line per week; detail in weeks/Wnn.md.

## Phase 0 (W00–W04)
- [x] W00 Setup and calibration: The agent-ready repository (all 7 WPs merged; owner tasks O-3, O-4 carried over)
- [x] W01 Pipeline I: Parse and normalise the core sources (all 7 WPs merged; calibration ≈2% per M-eq, schedule kept; owner task O-6 carried over)
- [x] W02 Pipeline II: Components, words, alignment (all 6 WPs merged; calibration ≈3% per M-eq, capacity ≈20 M-eq, schedule kept; carry-overs: owner tasks O-6 and O-7, W02-3 D7 confirmation, W02-6 full-file run in W03)
- [x] W03 Pipeline III and release 0.1: A deterministic, validated release (all 7 WPs merged, PRs #27–#35; calibration ≈2.5% per M-eq, capacity ≈22 M-eq, schedule kept; carry-overs: O-6, O-7, D7, O-9; 54 core-reading failures for Gate 0; W03-2 AC4 tag counts)
- [x] W04 Scheduler core and simulation · Gate 0: Decide the launch facet set with evidence (all 6 WPs merged, PRs #38–#43; hotfix #44; Gate 0 passed 2026-12-03; calibration ≈2.4% per M-eq, capacity ≈23 M-eq, schedule kept; carry-overs: workload gate rerun at W09 (ADR-0002), spot-check flags, O-6, O-7, D7, O-9)

## Phase 1 (W05–W18)
- [x] W05 Server foundation: The composition root and its rails (all 6 WPs merged, PRs #47–#52; calibration 0.52, ≈1.5% per M-eq, pooled ≈2.3%, capacity ≈26 M-eq, schedule kept; carry-overs: O-12 and O-13 for W06, `requireUser` seam, `kizuna_app` password for staging, `./openapi` export before W06-3, CI concurrency cap)
- [x] W06 Accounts, web shell, staging: Sign in on a real URL (all 8 WPs merged, PRs #55, #57–#63; calibration 0.67 on the five measured WPs, ≈1.8% per M-eq, schedule kept; sign-in works locally, the real URL did not happen: carried to W15 with O-12 and O-13 by the owner, 2026-12-30)
- [x] W07 Memory module: The event log and traces, correct under concurrency (all 5 WPs merged, PRs #68–#72; no strikes, no must-fix; schedule kept; carry-overs: owner hand test of sign-in, O-6, O-7, D7, O-9)
- [x] W08 Walking skeleton: First end-to-end study session (all 6 WPs merged, PRs #75–#80; no strikes, 1 must-fix, fixed; schedule kept; carry-overs: O-14 with the sign-in test, O-6, O-7, D7, O-9)
- [x] W09 Planner v1: Explainable sessions within the time budget (all 6 WPs merged, PRs #82–#87; no strikes, 1 must-fix, fixed; schedule kept; workload gate passes on time and progress but not on recall: rule for stuck items in W10-5, gate blocking in W10-2; carry-overs: O-14, O-6, O-7, D7, O-9)
- [x] W10 Curriculum and lessons: Learners can progress (all 7 WPs merged, PRs #90–#96; no strikes, no must-fix; schedule kept; workload gate passes and blocks CI, recall on the assumption of ADR-0003; carry-overs: O-14, O-6, O-7, D7, O-9)
- [ ] W11 Session client: Resilient and pleasant to use (approved 2027-01-01; 5 WPs, none started)
- [ ] W12 Classifier, distractors · consolidation: Diagnostic data from day 1
- [ ] W13 Learner screens: Progress you can see
- [ ] W14 Engagement basics: Goal, XP, streak, all honest
- [ ] W15 Public surface: Staging go-live (from W06), indexable pages, a waitlist
- [ ] W16 Production basics: Safe to hold real user data
- [ ] W17 Consolidation: Hardening
- [ ] W18 Private beta · Gate 1 (technical): Real learners

## Phase 2 (W19–W26)
- [ ] W19 Population statistics: A calibrated baseline
- [ ] W20 Group effects and confusion: The core signal
- [ ] W21 Detectors and lifecycle: Hypotheses that can say no
- [ ] W22 Insights UI · partial consolidation: Knots learners can trust
- [ ] W23 Interventions I: Focus drills
- [ ] W24 Interventions II: Complete template set
- [ ] W25 Experiment framework: Measured, not assumed
- [ ] W26 Simulation gates · consolidation · Gate 2 (technical): All CI gates on

## Phase 3 (W27–W32)
- [ ] W27 Billing: Money works end to end
- [ ] W28 Engagement v1: Motivation without grinding
- [ ] W29 Onboarding and semantics: Faster start for experienced learners
- [ ] W30 Learning polish: Better schedules
- [ ] W31 Consolidation: launch polish: Accessible, fast, legal
- [ ] W32 Public launch · Gate 3: Ship
