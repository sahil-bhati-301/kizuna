import { setImmediate } from 'node:timers/promises';
import { createSeededRng } from '@kizuna/kernel';
import { beforeAll, describe, expect, it } from 'vitest';
import { readSnapshot } from './cli/snapshot.js';
import { DEFAULT_SEED, DEFAULT_SNAPSHOT } from './cli/workload.js';
import {
  DEFAULT_WORKLOAD_CONFIG,
  gateLearners,
  LAUNCH_FACETS,
  runGateLearner,
  summariseGate,
  type GateLearnerResult,
  type WorkloadSummary,
} from './domain/workload.js';

// W09-6 AC2, with the app's planner since W09-4: the simulated learners remember about as well as
// the scheduler expects, 85% to 92% of due reviews. That holds without the few items they are stuck
// on. With them it does not, which is what fails the gate: see docs/plan/wp/W09-4.md.
// 20 of the 200 learners are enough here; `pnpm sim:workload` runs them all. The test pauses after
// each learner: a test process that is blocked for 60 s fails the run.

describe('simulated recall of due reviews (W09-6 AC2, AC4)', () => {
  let summary: WorkloadSummary;
  beforeAll(async () => {
    const config = { ...DEFAULT_WORKLOAD_CONFIG, learners: 20 };
    const curriculum = readSnapshot(DEFAULT_SNAPSHOT);
    const results: GateLearnerResult[] = [];
    for (const learner of gateLearners(createSeededRng(DEFAULT_SEED), config)) {
      results.push(runGateLearner(learner, config, curriculum));
      await setImmediate();
    }
    summary = summariseGate(results, config, curriculum).summary;
  }, 300_000);

  it('is between 85% and 92% without the stuck items, over more than 50,000 answers', () => {
    const { dueWithoutStuck } = summary.recall;
    expect(dueWithoutStuck.answered).toBeGreaterThan(50_000);
    expect(dueWithoutStuck.share).toBeGreaterThanOrEqual(0.85);
    expect(dueWithoutStuck.share).toBeLessThanOrEqual(0.92);
  });

  it('is reported per launch facet and for first, second and later reviews', () => {
    const { byFacet, byReview } = summary.recall;
    expect(Object.keys(byFacet).sort()).toEqual([...LAUNCH_FACETS].sort());
    for (const s of [...Object.values(byFacet), ...Object.values(byReview)])
      expect(s.answered).toBeGreaterThan(0);
  });

  it('reports the share of items missed on five study days in a row', () => {
    const { stuck } = summary.recall;
    expect(stuck.items).toBeGreaterThan(0);
    expect(stuck.share).toBeCloseTo(stuck.stuck / stuck.items, 12);
  });
});
