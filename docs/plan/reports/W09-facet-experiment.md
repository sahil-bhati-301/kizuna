# W09 facet experiment

Seed 20260302 · base commit 2ed391a · curriculum 0.1.1 · 200 learners x 180 days per run · goal 10 min, retention 0.90.
Regenerate with `pnpm sim:facets`. 30 runs; each is the workload gate with the app's planner (W09-4).

| # | facets | new/day | typed s | gate | within time | recall | without stuck | kanji met | p50 / p90 min | old p50 / p90 | catch-up |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | launch | 5 | 6 | fail | 98.5% | 65.0% | 88.0% | 683 | 5.66 / 8.58 | 17.66 / 32.97 | 0.8% |
| 2 | launch | 10 | 6 | fail | 99.5% | 66.0% | 88.2% | 1050.5 | 5.50 / 8.36 | 19.35 / 33.10 | 0.8% |
| 3 | launch | 15 | 6 | fail | 100.0% | 66.8% | 88.3% | 1112 | 5.47 / 8.31 | 19.49 / 33.11 | 0.7% |
| 4 | launch+reading_on | 5 | 6 | fail | 98.0% | 62.0% | 87.7% | 506 | 5.87 / 8.69 | 18.63 / 33.04 | 0.7% |
| 5 | launch+reading_on | 10 | 6 | fail | 97.5% | 62.5% | 87.7% | 530 | 5.85 / 8.69 | 19.89 / 33.07 | 0.7% |
| 6 | launch+reading_on | 15 | 6 | fail | 97.5% | 62.5% | 87.7% | 530 | 5.85 / 8.69 | 20.57 / 33.13 | 0.7% |
| 7 | launch+reading_kun | 5 | 6 | fail | 94.5% | 57.7% | 87.2% | 539.5 | 6.26 / 9.08 | 18.27 / 32.99 | 0.6% |
| 8 | launch+reading_kun | 10 | 6 | fail | 92.5% | 56.8% | 87.2% | 575.5 | 6.34 / 9.20 | 20.76 / 33.15 | 0.6% |
| 9 | launch+reading_kun | 15 | 6 | fail | 92.5% | 56.8% | 87.2% | 575.5 | 6.34 / 9.20 | 21.00 / 33.15 | 0.6% |
| 10 | launch+recognition | 5 | 6 | fail | 99.0% | 75.0% | 89.1% | 533 | 4.07 / 6.51 | 16.64 / 33.31 | 1.0% |
| 11 | launch+recognition | 10 | 6 | fail | 99.5% | 76.6% | 89.3% | 587 | 3.90 / 6.30 | 17.61 / 33.50 | 1.0% |
| 12 | launch+recognition | 15 | 6 | fail | 99.5% | 76.6% | 89.3% | 588 | 3.91 / 6.31 | 17.34 / 33.65 | 1.0% |
| 13 | launch+all3 | 5 | 6 | fail | 99.5% | 63.6% | 87.9% | 281.5 | 5.36 / 7.99 | 18.13 / 33.22 | 0.8% |
| 14 | launch+all3 | 10 | 6 | fail | 99.5% | 63.5% | 87.9% | 282 | 5.36 / 7.99 | 18.93 / 33.37 | 0.8% |
| 15 | launch+all3 | 15 | 6 | fail | 99.5% | 63.5% | 87.9% | 282 | 5.36 / 7.99 | 19.81 / 33.47 | 0.8% |
| 16 | launch | 5 | 10 | fail | 73.0% | 65.3% | 88.1% | 569.5 | 6.43 / 9.68 | 22.12 / 33.06 | 1.5% |
| 17 | launch | 10 | 10 | fail | 76.0% | 65.9% | 88.3% | 747 | 6.36 / 9.61 | 24.56 / 33.17 | 1.5% |
| 18 | launch | 15 | 10 | fail | 82.5% | 67.0% | 88.3% | 763.5 | 6.32 / 9.56 | 24.63 / 33.26 | 1.5% |
| 19 | launch+reading_on | 5 | 10 | fail | 62.5% | 62.3% | 87.8% | 357 | 6.71 / 9.89 | 23.09 / 33.24 | 1.3% |
| 20 | launch+reading_on | 10 | 10 | fail | 53.0% | 61.1% | 87.7% | 357.5 | 6.82 / 9.99 | 24.83 / 33.22 | 1.3% |
| 21 | launch+reading_on | 15 | 10 | fail | 53.0% | 61.1% | 87.7% | 357.5 | 6.82 / 9.99 | 25.59 / 33.32 | 1.3% |
| 22 | launch+reading_kun | 5 | 10 | fail | 36.5% | 57.6% | 87.3% | 381 | 7.17 / 10.22 | 23.41 / 33.16 | 1.2% |
| 23 | launch+reading_kun | 10 | 10 | fail | 35.0% | 56.5% | 87.2% | 381 | 7.26 / 10.24 | 25.13 / 33.28 | 1.1% |
| 24 | launch+reading_kun | 15 | 10 | fail | 35.0% | 56.5% | 87.2% | 381 | 7.26 / 10.24 | 25.51 / 33.32 | 1.1% |
| 25 | launch+recognition | 5 | 10 | fail | 96.5% | 75.8% | 89.3% | 442 | 4.81 / 7.80 | 20.94 / 33.94 | 1.4% |
| 26 | launch+recognition | 10 | 10 | fail | 98.0% | 76.9% | 89.3% | 474.5 | 4.67 / 7.68 | 23.31 / 34.46 | 1.3% |
| 27 | launch+recognition | 15 | 10 | fail | 97.0% | 76.2% | 89.3% | 471.5 | 4.76 / 7.75 | 23.47 / 34.77 | 1.3% |
| 28 | launch+all3 | 5 | 10 | fail | 95.0% | 63.7% | 88.0% | 204 | 6.32 / 9.27 | 23.24 / 33.73 | 1.2% |
| 29 | launch+all3 | 10 | 10 | fail | 95.0% | 63.7% | 88.0% | 204 | 6.32 / 9.27 | 24.94 / 33.88 | 1.2% |
| 30 | launch+all3 | 15 | 10 | fail | 95.0% | 63.7% | 88.0% | 204 | 6.32 / 9.27 | 25.60 / 34.13 | 1.2% |

The gate needs all three: at least 90% of learners within their time, at least 80% recall, and at least 200 kanji met by the middle learner in 180 days.

Columns: "within time" is the share of learners with at most 10 minutes of review on 90% of their study days, and catch-up only after a break. "Recall" is the share of due reviews answered right; "without stuck" leaves out items missed on five study days in a row. p50 and p90 are daily review minutes over all study days. "Old" is the same setting in [W04-facet-experiment.md](W04-facet-experiment.md): stub planner, learners who forgot too fast; no learner stayed within the time there.

## Limits
- Simulated learners with parameters not fitted to data (W04-2, fixed by W09-6). No real data.
- One seed; differences of a few points are noise.
- Review time leaves out the first questions of a new item and its lesson card, as in W04. The session's time limit does count them.
- New kanji come before new words, and words do not count towards the daily limit (rule of the simulation until W10-2).
- `recognition` has only choice questions here; the planner still reserves time for typed ones.
