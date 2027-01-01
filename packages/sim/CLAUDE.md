# sim: rules for Claude

Synthetic learners for simulation and benchmarks (arch §8.2, §8.6). **Dev and CI only**: no app or module may import it (dependency-cruiser rule `sim-dev-and-ci-only`). May depend on `kernel`, `memory` and, for the planner, `drills` only (rule `sim-imports-kernel-memory-and-drills-only`).

## Public API (import from `@kizuna/sim` only; `src/index.ts` is the single entry)

- Config: `SimConfig`, `DEFAULT_SIM_CONFIG` (deep-frozen; build a new object to sweep).
- Population: `drawLearner(rng, config)` → `{ ability }`, `drawItemDifficulty(rng, facet, config)`.
- Memory: `GroundTruthTrace`, `forgettingCurve(t, s)`, `growStability(s, r, { a, b, c })`, `startGroundTruth(at, memory)`, `recallProbability(trace, at, { difficulty })`, `reviewGroundTruth(trace, { correct, at, difficulty }, { ...memory, a })`.
- Answers: `simulateAnswer(rng, { mode: 'typed', recall } | { mode: 'mc', recall, k }, { dontKnowRate })`.
- Recall report: types `RecallSummary`, `Share` (`WorkloadSummary.recall`). `src/domain/recall.ts` counts due reviews and stuck items one learner at a time; `src/recall-gate.test.ts` holds 85% to 92% right on due reviews without stuck items (20 learners, 180 days).
- Latency: `drawLatencyMs(rng, mode, latency)`. Adherence: `simulateAdherence(rng, days, adherence)` → `'study' | 'break' | 'long_break'` per day.

## The simulated day (W09-4)
- One session per study day, all by the app's rules: `selectItems`, `sequence`, `isPractice`, `returns`, `putBack` and `paceNext` from `drills`; `applyAnswer` and `reviewAt` from `memory`. Never write a second copy of a choosing rule here.
- One rule has no shared code and must be changed here too: the learner's own speed (`domain/speed.ts`, from `getAnswerSpeeds`).
- Words come from the snapshot, which has the app's `curriculumWords`, and unlock by `offerWords` (W10-2). `newLimit` counts kanji only.
- New kanji come in the order of the snapshot, which is the app's track, and `offerNew` from `drills` holds look-alikes back (W10-1).
- Teaching again (W10-5): the app's rule decides; `missedDays` from `memory` counts. What the card does to the hidden memory is `memory.reteachStrength` (0.5; ADR-0003, an assumption). `pnpm sim:workload --reteach 0` shows the gate without it: report both.
- The choice after a card shown again has the kind `reteach`: review time, but not in the recall report.
- `brakeShare` tries another brake than the planner's. `hardStop` ends a session at the time limit, which the app does not do.
- The gate (`judgeGate`) has three parts: time, recall (≥ 80% of due reviews) and progress (≥ 200 kanji in 180 days for the middle learner). It passes since W10-2 and blocks CI (one seed); run all three seeds after a change of the planner. It leans on ADR-0003: with `--reteach 0` recall is 75%. Do not change the learners to make it pass.
- `pnpm sim:workload` runs three seeds, `pnpm sim:facets` 30 settings, on all processor cores (`cli/run-gates.ts`); the result does not depend on how many. About 0.5 s per learner on four cores.

## Decisions (W11-1)
- Putting a missed question back comes from `drills/session`; the gate gave exactly the same output before and after the move.
- Cards are steps (`input: 'card'`) right before their question, as on the session screen, because `paceNext` looks at them. That alone changed no figure either.
- Pacing is on, as in the app. Seed 20260302, 200 learners, without and with it: within the goal 95.0% and 94.5%, due reviews right 88.4% and 88.4%, middle learner 386.5 and 386.5 kanji. The other two seeds pass too (95.5%, 93.5%). The differences are within chance: another order gives the same random numbers to other questions, which is also why the golden changed.
- The second try after another real reading is not simulated: simulated answers are only right, wrong or "I don't know".

## Ground-truth model (W04-2 Q1a, Q5; W09-6 Q1a; deliberately not FSRS)

- One hidden state per (learner, item, facet): stability `s` and the last review time. `s` has the scheduler's meaning: days until recall is 90% (at d = 0).
- Recall: `R = 0.9^(t / (s · e^(−d)))`, t in elapsed days, d = item difficulty (d = 0: plain curve). Exponential, so it meets the FSRS power law at t = s and falls much faster at long t.
- Correct review: `s ← s · (1 + a · e^(−b·s) · (e^(c·(1 − R)) − 1))`, R at review time (spacing effect: no growth at R = 1). Wrong review: `s ← s · lapseFraction`.
- `a` is the learner's ability: log-normal per learner. `d` = exponential per-item term + the facet's population-wide term (`facetDifficulty`, injectable per facet).
- Answers: typed correct with probability R; a failed typed recall is "I don't know" with `dontKnowRate`. MC: recall, else guess with γ = 1/k, so `p = γ + (1 − γ)·R`; never "I don't know" (Q3).
- Latency: log-normal per exercise type. Adherence: study runs and geometric short breaks, plus one long break per block at a seeded offset; `studyRate` is the overall rate, long breaks included (Q4); `meanBreakDays` counts short breaks only.

## Defaults (all in `DEFAULT_SIM_CONFIG`, `src/domain/population.ts`)

| Key                   | Value                                                                     | Source                               |
| --------------------- | ------------------------------------------------------------------------- | ------------------------------------ |
| `latency.typed`       | median 7000 ms, σ 0.5                                                     | Q2a                                  |
| `latency.mc`          | median 4000 ms, σ 0.5                                                     | Q2a                                  |
| `adherence`           | studyRate 0.85, meanBreakDays 1.5, longBreakDays 7, longBreakEveryDays 90 | Q2a, Q4                              |
| `dontKnowRate`        | 0.3                                                                       | Q2a                                  |
| `memory.c`            | 5.5                                                                       | W09-6 Q1a, fixed                     |
| `memory` (rest)       | b 0.01, lapseFraction 0.3, initialStability 3 days                        | provisional in W04-2, fixed by W09-6 |
| `memory.reteachStrength` | 0.5 | ADR-0003 |
| `learner`             | abilityMedian 3, abilitySigma 0.25                                        | provisional in W04-2, fixed by W09-6 |
| `item.difficultyMean` | 0.3                                                                       | provisional in W04-2, fixed by W09-6 |
| `facetDifficulty`     | context 0.2, reading_on 0.2, reading_kun 0.4, others 0                    | provisional in W04-2, fixed by W09-6 |

None of the memory, learner, item and facet values is fitted to data (fitting is out of scope). Since W09-6 they change only with an ADR.

The learners from before W09-6 (`R = exp(−t / (s · e^(−d)))`, c 2) can be rebuilt from config: `memory` with initialStability `3·ln(1/0.9)`, b `0.01/ln(1/0.9)`, c 2, lapseFraction 0.3. They give the same answers; only `truthStability` is scaled by `ln(1/0.9)`.

## Rules

- Import-graph rules (nothing imports sim; sim imports only kernel, memory and drills) are enforced by dependency-cruiser and proven by `test/boundaries` (W05-6). `src/boundaries.test.ts` keeps only what it cannot express: package.json shape and dependencies, own CLAUDE.md, npm imports in sim sources, `node:` builtins only in `src/cli/`.
- Everything lives in `src/domain/` and is pure: the kernel `Rng` and all times are injected. No `Date.now()`, no `Math.random()`, no `new Date()` without arguments, no I/O.
- Never mutate an input trace; return new objects.
- Same seed and inputs give identical output. Changing the order or number of `rng` draws changes every downstream result: treat it as a behaviour change.
- Out of scope until Phase 2 (W19–W26): injected weaknesses and the false-knot and recall gates.

## How to test

- `pnpm verify:affected` from the repo root. Tests are `src/**/*.test.ts` (Vitest, fast-check). Distribution tests use fixed seeds and ±5% bands; `src/integration.test.ts` runs one learner through memory's adapter for 30 days.
