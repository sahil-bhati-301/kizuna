# ADR-0002: Launch facet set and default new-kanji limit
Status: accepted · Date: 2026-12-02

## Context
Memory §4.1 puts `meaning`, `context` and `word_meaning` on at launch and keeps `reading_on`, `reading_kun` and `recognition` off until the workload gate passes (arch §4.1, §8.6; open decisions §14 items 4 and 9). The gate: at least 90% of simulated learners keep daily review time within 10 minutes on 90% of study days, with catch-up days only in the grace after a break.

W04-4 ran the W04-3 gate on 30 configurations: five facet sets, new-kanji limits 5, 10 and 15, typed latency median 6 s and 10 s (200 learners, 180 days, seed 20260302). Evidence: [W04-facet-experiment.md](../reports/W04-facet-experiment.md). It uses a stub planner and simulated learners with provisional parameters, and has no real data.

## Decision
Result: **no configuration passes**. Every run has a 0.0% learner pass rate. Even the lightest (run 1: launch set, 5 new a day, typed 6 s) has p50 17.66 min and p90 32.97 min of daily review. Run 10 (launch + recognition, 5 a day, 6 s) has the lowest p50, 16.64 min.

Recommendation, least bad and provisional:
- Launch set: `meaning`, `context` and `word_meaning` only. `reading_on`, `reading_kun` and both together with the rest raise p50 over the launch set at 5 a day (runs 4, 7 against 1; 19, 22 against 16). `recognition` lowers p50 a little (runs 10 and 25 against 1 and 16) but raises p90 (33.31 and 33.94 against 32.97 and 33.06), and no run is near the goal, so the evidence does not support enabling any flagged facet.
- Default new limit: 5 a day. It has the lowest p50 for every facet set at both latencies and the lowest catch-up rate at typed 10 s (runs 16 to 18).
- Flagged facets stay off, as the spec already says. Nothing here should be read as passing the gate.

Because the gate fails everywhere, the limit and set cannot be tuned out of this. What must change before Gate 0 can call the workload acceptable:
- The W09 planner must cap or defer reviews so a day fits the goal (the stub planner does not), then rerun this matrix.
- The simulated learners' ground-truth defaults (W04-2, provisional) and the 10-minute goal should be checked, since p50 is already above the goal at the lightest load.

Default desired retention (0.85 vs 0.90, §14 item 4): not borderline, so no extra row; kept in the backlog.

## Consequences
- Easier: the launch set is the smallest, so it is the cheapest to ship and measure.
- Harder: the gate cannot be marked passed; CI keeps it report-only (W04-3 Q11).
- Reopen when: the W09 planner lands (rerun `pnpm sim:facets` and revise this ADR); the ground-truth parameters are fitted; beta data arrives in Phase 3 (replace the simulated learners with measured review times).
- The facet set is config. No code or spec digest changes until the owner accepts this ADR (O-11).

## Note, 2026-12-31 (W09-6)
The figures above used simulated learners who forgot far too fast: they were right on 29.5% of due reviews, when the scheduler aims for 90%. W09-6 corrected them to 86.1% and then fixed their values; a change now needs an ADR. With the same stub planner and 10 new kanji a day, the launch set still fails (0 of 200 learners pass), but daily review time falls from p50 20.90 and p90 32.81 minutes to 12.40 and 16.15. The decision stands until W09-4 reruns all 30 settings with the real planner. Values tried: [W09-6](../wp/W09-6.md).

## Update, 2026-12-31 (W09-4): real planner, corrected learners
Status of this update: accepted by the owner, 2026-12-31. It keeps every default for learners as it was.

All 30 settings were run again with the planner the app uses and the learners of W09-6 (200 learners, 180 days, seed 20260302). The gate now checks three things: time, recall (at least 80% of due reviews right) and progress (the middle learner meets at least 200 kanji). Evidence: [W09-facet-experiment.md](../reports/W09-facet-experiment.md), three seeds and the comparisons in [W09-4](../wp/W09-4.md).

- **Gate state: still fails, for a new reason.** With the launch set, 5 new a day and typical answer times, 94.5% to 97% of learners stay within their time (it was 0%), and the middle learner meets about 655 kanji. Recall is 65%. About 1.5% of items get stuck: they are asked and missed every day, and make up a quarter of the due reviews. Without them recall is 88%. No setting passes, so CI stays report-only.
- **Launch set: unchanged** (`meaning`, `context`, `word_meaning`). Each reading facet costs time and kanji met, and lowers recall. `recognition` looks lighter (recall 75% to 77%), but it is asked by choice only, where a guess can be right. It also fails the gate, so it stays off.
- **Daily limit: unchanged, 5 new kanji.** 10 or 15 a day also stay within the time, and learners meet more kanji, but in the simulation kanji come before words, so that growth is at the cost of words. Look again after W10-2.
- **Retention: stay at 0.90.** At 0.85 only 43% to 48% of learners stay within their time and recall falls to 38%: more misses mean more stuck items. The idea that 0.85 saves work does not hold here.
- **Slow typists.** At 10 seconds for a typed answer only 73% of learners stay within their time (run 16). The gate uses 7 seconds.
- The points under "What must change" are answered: the planner keeps the day within the goal, and the learners were checked (W09-6).
- Reopen when: the app has a rule for stuck items (backlog, W09-4), words have their own unlock rule (W10-2), or beta data arrives.

## Update, 2026-12-31 (W10-2): the gate passes and blocks CI
Status of this update: taken under the owner's advance approval for week 10 ("take all recommended options", 2026-12-31).

New kanji and new words now take turns, and only kanji count towards the daily limit. 200 learners, 180 days, 5 new kanji a day; each cell gives the seeds 20260302, 20260303 and 20260304.

| | Brake 45% (the value until now) | **Brake 35%** | Brake 35%, no effect of the card assumed (ADR-0003) |
|---|---|---|---|
| Within time (needs 90%) | 75.5 / 79.0 / 76.0% | **95.0 / 95.5 / 95.0%** | 93.5 / 94.0 / 95.0% |
| Recall (needs 80%) | 88.3 / 88.3 / 88.4% | **88.4 / 88.3 / 88.4%** | 74.6 / 75.0 / 74.8% |
| Kanji met, middle learner (needs 200) | 445 / 445 / 445 | **386.5 / 387 / 387** | 359 / 361 / 360.5 |
| Review p50 / p90 min (first seed) | 4.96 / 8.87 | **4.31 / 7.60** | 5.60 / 8.87 |

- **The brake goes from 45% to 35%.** New items stop when expected reviews reach this share of the daily goal. With 45% nearly all learners who failed needed four or five study days to clear the backlog of a week or more away, and the gate allows three. The learners and the gate are unchanged. The price: about 13% fewer kanji in 180 days. At 30% (first seed) 99% stay within time and the middle learner meets 348.
- **Gate state: passes with all three seeds, and the CI step is blocking** (one seed, for time).
- **It still rests on ADR-0003.** If a card shown again does nothing by itself, recall is 75% and the gate fails.
- Launch set, daily limit of 5 and retention 0.90: unchanged. The 30 settings of `pnpm sim:facets` were not run again.
- To go back to the faster pace, set `BRAKE_SHARE` to 0.45 in `packages/drills/src/domain/select.ts`, raise `PLANNER_VERSION`, and make the CI step report-only again.
