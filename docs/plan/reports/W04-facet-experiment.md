# W04 facet experiment

Seed 20260302 · base commit 55979a1 · curriculum 0.1.1 · 200 learners x 180 days per run · goal 10 min, retention 0.90.
Regenerate with `pnpm sim:facets`. 30 runs; each is the W04-3 workload gate.

| # | facets | new/day | typed s | gate | pass rate | p50 min | p90 min | catch-up |
|---|---|---|---|---|---|---|---|---|
| 1 | launch | 5 | 6 | fail | 0.0% | 17.66 | 32.97 | 0.1% |
| 2 | launch | 10 | 6 | fail | 0.0% | 19.35 | 33.10 | 0.5% |
| 3 | launch | 15 | 6 | fail | 0.0% | 19.49 | 33.11 | 0.3% |
| 4 | launch+reading_on | 5 | 6 | fail | 0.0% | 18.63 | 33.04 | 0.2% |
| 5 | launch+reading_on | 10 | 6 | fail | 0.0% | 19.89 | 33.07 | 0.2% |
| 6 | launch+reading_on | 15 | 6 | fail | 0.0% | 20.57 | 33.13 | 0.5% |
| 7 | launch+reading_kun | 5 | 6 | fail | 0.0% | 18.27 | 32.99 | 0.1% |
| 8 | launch+reading_kun | 10 | 6 | fail | 0.0% | 20.76 | 33.15 | 0.3% |
| 9 | launch+reading_kun | 15 | 6 | fail | 0.0% | 21.00 | 33.15 | 0.5% |
| 10 | launch+recognition | 5 | 6 | fail | 0.0% | 16.64 | 33.31 | 0.3% |
| 11 | launch+recognition | 10 | 6 | fail | 0.0% | 17.61 | 33.50 | 0.5% |
| 12 | launch+recognition | 15 | 6 | fail | 0.0% | 17.34 | 33.65 | 0.6% |
| 13 | launch+all3 | 5 | 6 | fail | 0.0% | 18.13 | 33.22 | 0.2% |
| 14 | launch+all3 | 10 | 6 | fail | 0.0% | 18.93 | 33.37 | 0.3% |
| 15 | launch+all3 | 15 | 6 | fail | 0.0% | 19.81 | 33.47 | 0.3% |
| 16 | launch | 5 | 10 | fail | 0.0% | 22.12 | 33.06 | 1.2% |
| 17 | launch | 10 | 10 | fail | 0.0% | 24.56 | 33.17 | 5.0% |
| 18 | launch | 15 | 10 | fail | 0.0% | 24.63 | 33.26 | 5.6% |
| 19 | launch+reading_on | 5 | 10 | fail | 0.0% | 23.09 | 33.24 | 1.7% |
| 20 | launch+reading_on | 10 | 10 | fail | 0.0% | 24.83 | 33.22 | 5.1% |
| 21 | launch+reading_on | 15 | 10 | fail | 0.0% | 25.59 | 33.32 | 6.3% |
| 22 | launch+reading_kun | 5 | 10 | fail | 0.0% | 23.41 | 33.16 | 1.5% |
| 23 | launch+reading_kun | 10 | 10 | fail | 0.0% | 25.13 | 33.28 | 5.7% |
| 24 | launch+reading_kun | 15 | 10 | fail | 0.0% | 25.51 | 33.32 | 5.9% |
| 25 | launch+recognition | 5 | 10 | fail | 0.0% | 20.94 | 33.94 | 1.1% |
| 26 | launch+recognition | 10 | 10 | fail | 0.0% | 23.31 | 34.46 | 2.3% |
| 27 | launch+recognition | 15 | 10 | fail | 0.0% | 23.47 | 34.77 | 3.0% |
| 28 | launch+all3 | 5 | 10 | fail | 0.0% | 23.24 | 33.73 | 1.7% |
| 29 | launch+all3 | 10 | 10 | fail | 0.0% | 24.94 | 33.88 | 3.0% |
| 30 | launch+all3 | 15 | 10 | fail | 0.0% | 25.60 | 34.13 | 3.0% |

Columns: pass rate is the share of learners passing (gate needs 90%); p50 and p90 are daily review minutes pooled over studied learner-days; catch-up is catch-up days over studied days.

## OPEN-Q answers used
- W04-1 Q5-Q7: ts-fsrs 5.4.2 (FSRS-6), `enable_short_term=false`; lesson-day typed misses keep the next learning day.
- W04-2 Q3-Q6: "I don't know" on typed answers only; 85% study rate includes 7-day breaks; R = exp(-t / (s e^-d)); ground-truth defaults provisional.
- W04-3 Q4-Q11: capacity = goal / median latency; lessons spend budget; grace = first 3 study days after a break of 3+ days; pooled nearest-rank p50/p90; one lapse per trace per day.

## Limits
- Stub planner, not the W09 planner: the gate shows what a simple planner can hold, not what the real one will.
- Simulated learners with provisional, unfitted parameters (W04-2). No real data.
- One seed; differences of a few points in pass rate are noise.
