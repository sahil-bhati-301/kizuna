# ADR-0003: What teaching an item again does for a simulated learner
Status: accepted (owner, 2026-12-31, W10-5 Q1a and Q2a, taken in advance) · Date: 2026-12-31

## Context
W09-4 found that about 1.5% of items get stuck: they are asked and missed every day, and the workload gate (arch §8.6) fails on recall because of them. W10-5 adds a rule to the app: after three missed learning days in a row a due item is taught again (its card, a choice, then the typed question).

The simulated learners had no answer to the question "what does seeing the card again do to the hidden memory?". W09-6 fixed their values, so a new one needs an ADR. We have no data from real learners.

## Decision
- When the card is shown again, a hidden memory that is weaker than half of a first lesson starts again at that strength: a stability of 1.5 days instead of 3 (`memory.reteachStrength` 0.5). A stronger one stays as it is. Nothing else about the learners changes.
- **This is an assumption, not a finding.** Every report of the gate also gives the result with strength 0, where the card itself does nothing and only the extra answers count: `pnpm sim:workload --reteach 0`.
- The choice after the card does not count as a due review in the recall figure, and the seconds of the card count as review time.

## Evidence
200 learners, 180 days, 5 new kanji a day, launch set. Each cell gives the seeds 20260302, 20260303 and 20260304. "Before" is `main` after W10-7, without the rule.

| | Before | Rule, no effect assumed (0) | Rule, half a lesson (0.5) |
|---|---|---|---|
| Recall (needs 80%) | 63.3 / 63.5 / 63.2% | 76.6 / 77.1 / 76.9% | **88.4 / 88.4 / 88.4%** |
| Stuck items | 1.55 / 1.56 / 1.58% | 0.58 / 0.57 / 0.57% | 0 / 0.001 / 0.002% |
| Within time (needs 90%) | 65.5 / 75.0 / 68.5% | 89.0 / 86.5 / 87.5% | 80.5 / 84.5 / 79.0% |
| Kanji met, middle learner (needs 200) | 587 / 590 / 586 | 597 / 599 / 599 | 584 / 587 / 590 |
| Review p50 / p90 min (first seed) | 6.65 / 9.79 | 5.86 / 9.34 | 4.86 / 8.79 |

- What rests on the assumption: **passing the recall part.** Without any effect the rule still helps, but recall stays just under 80%.
- How much it helps hardly matters: in the planning prototype a third, a half and a full lesson gave the same recall (docs/plan/weeks/W10.md).
- The typed answer minutes after the card still counts as a due review. Without those answers recall is 88.3% instead of 88.4% (60 learners, first seed), so they do not flatter the figure.
- The gate still fails, now on time. Nearly all learners who fail it are over their time on few days, but have more due than two days can hold outside a break ("catch-up").

## Consequences
- Easier: the recall part of the gate can pass, and W10-2 can try to make the gate blocking.
- Harder: a passing gate now depends on something we have not seen in real learners. Say so wherever the gate is quoted.
- Revisit when: beta data arrives (W18). Compare the first typed answers on the days after a card shown again with those of items missed equally often. If there is no gain, set the strength to 0 and bring the full help (H8, W23) forward.
