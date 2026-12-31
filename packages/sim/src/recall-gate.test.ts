import { setImmediate } from 'node:timers/promises';
import { createSeededRng } from '@kizuna/kernel';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SEED, DEFAULT_SNAPSHOT, readSnapshot } from './cli/workload.js';
import {
  DEFAULT_WORKLOAD_CONFIG,
  LAUNCH_FACETS,
  workloadGateSteps,
  type WorkloadSummary,
} from './domain/workload.js';

// W09-6 AC2: over 200 seeded learners and 180 days with the stub planner on the launch set, 85% to
// 92% of the graduated reviews answered within one day of their due date are right.
// One run takes about 50 s, so every check shares it. It pauses after each learner:
// a test process that is blocked for 60 s fails the run (Vitest's "onTaskUpdate" timeout).

describe('simulated recall of due reviews (W09-6 AC2, AC4)', () => {
  let summary: WorkloadSummary;
  beforeAll(async () => {
    const steps = workloadGateSteps(
      createSeededRng(DEFAULT_SEED),
      DEFAULT_WORKLOAD_CONFIG,
      readSnapshot(DEFAULT_SNAPSHOT),
    );
    let step = steps.next();
    for (; !step.done; step = steps.next()) await setImmediate();
    summary = step.value.summary;
  }, 300_000);

  it('runs 200 learners for 180 days', () => {
    expect(summary.config.learners).toBe(200);
    expect(summary.config.days).toBe(180);
  });

  it('is between 85% and 92%, over more than 100,000 answers', () => {
    const { due } = summary.recall;
    expect(due.answered).toBeGreaterThan(100_000);
    expect(due.share).toBeGreaterThanOrEqual(0.85);
    expect(due.share).toBeLessThanOrEqual(0.92);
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
