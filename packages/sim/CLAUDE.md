# sim: rules for Claude

Synthetic learners for simulation and benchmarks (arch §8.2, §8.6). **Dev and CI only**: no app or module may import it (dependency-cruiser rule `sim-dev-and-ci-only`). May depend on `kernel` and `memory` only (rule `sim-imports-kernel-and-memory-only`). W04-3 drives it; W04-4 sweeps its config.

## Public API (import from `@kizuna/sim` only; `src/index.ts` is the single entry)
- Config: `SimConfig`, `DEFAULT_SIM_CONFIG` (deep-frozen; build a new object to sweep).
- Population: `drawLearner(rng, config)` → `{ ability }`, `drawItemDifficulty(rng, facet, config)`.
- Memory: `GroundTruthTrace`, `forgettingCurve(t, s)`, `growStability(s, r, { a, b, c })`, `startGroundTruth(at, memory)`, `recallProbability(trace, at, { difficulty })`, `reviewGroundTruth(trace, { correct, at, difficulty }, { ...memory, a })`.
- Answers: `simulateAnswer(rng, { mode: 'typed', recall } | { mode: 'mc', recall, k }, { dontKnowRate })`.
- Latency: `drawLatencyMs(rng, mode, latency)`. Adherence: `simulateAdherence(rng, days, adherence)` → `'study' | 'break' | 'long_break'` per day.

## Ground-truth model (W04-2 Q1a, Q5; deliberately not FSRS)
- One hidden state per (learner, item, facet): stability `s` in days and the last review time.
- Recall: `R = exp(−t / (s · e^(−d)))`, t in elapsed days, d = item difficulty (d = 0: plain curve). Exponential, so it falls much faster than the FSRS power law at long t.
- Correct review: `s ← s · (1 + a · e^(−b·s) · (e^(c·(1 − R)) − 1))`, R at review time (spacing effect: no growth at R = 1). Wrong review: `s ← s · lapseFraction`.
- `a` is the learner's ability: log-normal per learner. `d` = exponential per-item term + the facet's population-wide term (`facetDifficulty`, injectable per facet).
- Answers: typed correct with probability R; a failed typed recall is "I don't know" with `dontKnowRate`. MC: recall, else guess with γ = 1/k, so `p = γ + (1 − γ)·R`; never "I don't know" (Q3).
- Latency: log-normal per exercise type. Adherence: study runs and geometric short breaks, plus one long break per block at a seeded offset; `studyRate` is the overall rate, long breaks included (Q4); `meanBreakDays` counts short breaks only.

## Defaults (all in `DEFAULT_SIM_CONFIG`, `src/domain/population.ts`)
| Key | Value | Source |
|---|---|---|
| `latency.typed` | median 7000 ms, σ 0.5 | Q2a |
| `latency.mc` | median 4000 ms, σ 0.5 | Q2a |
| `adherence` | studyRate 0.85, meanBreakDays 1.5, longBreakDays 7, longBreakEveryDays 90 | Q2a, Q4 |
| `dontKnowRate` | 0.3 | Q2a |
| `memory` | b 0.01, c 2, lapseFraction 0.3, initialStability 3 days | provisional |
| `learner` | abilityMedian 3, abilitySigma 0.25 | provisional |
| `item.difficultyMean` | 0.3 | provisional |
| `facetDifficulty` | context 0.2, reading_on 0.2, reading_kun 0.4, others 0 | provisional |

Provisional values are starting points, not fitted to data (fitting is out of scope).

## Rules
- Import-graph rules (nothing imports sim; sim imports only kernel and memory) are enforced by dependency-cruiser and proven by `test/boundaries` (W05-6). `src/boundaries.test.ts` keeps only what it cannot express: package.json shape and dependencies, own CLAUDE.md, npm imports in sim sources, `node:` builtins only in `src/cli/`.
- Everything lives in `src/domain/` and is pure: the kernel `Rng` and all times are injected. No `Date.now()`, no `Math.random()`, no `new Date()` without arguments, no I/O.
- Never mutate an input trace; return new objects.
- Same seed and inputs give identical output. Changing the order or number of `rng` draws changes every downstream result: treat it as a behaviour change.
- Out of scope until Phase 2 (W19–W26): injected weaknesses and the false-knot and recall gates.

## How to test
- `pnpm verify:affected` from the repo root. Tests are `src/**/*.test.ts` (Vitest, fast-check). Distribution tests use fixed seeds and ±5% bands; `src/integration.test.ts` runs one learner through memory's adapter for 30 days.
