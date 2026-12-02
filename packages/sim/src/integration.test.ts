import { createSeededRng } from '@kizuna/kernel';
import {
  applyAnswer,
  gradeAnswer,
  startTrace,
  type FacetFamily,
  type LearningDay,
  type Trace,
} from '@kizuna/memory';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SIM_CONFIG,
  drawItemDifficulty,
  drawLatencyMs,
  drawLearner,
  recallProbability,
  reviewGroundTruth,
  simulateAdherence,
  simulateAnswer,
  startGroundTruth,
  type GroundTruthTrace,
} from './index.js';

// W04-2 AC5 + Test plan (golden/sim): one synthetic learner runs through W04-1's adapter
// (startTrace / applyAnswer / gradeAnswer) for 30 simulated days. The full log is byte-identical
// across two runs with the same seed, differs for another seed, and never touches the wall clock
// or Math.random. This test is a minimal driver; the real planner-driven loop is W04-3.

const DAY = 86_400_000;
const START = new Date('2026-01-05T09:00:00.000Z');
// Fake learning-day rule (as in memory's tests): a learning day starts at 04:00 UTC.
const learningDay: LearningDay = (from, n) => {
  const shifted = new Date(from.getTime() - 4 * 3_600_000);
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + n, 4),
  );
};
const MC_CHOICES = 4;

interface Item {
  readonly id: string;
  readonly facet: FacetFamily;
  readonly difficulty: number;
  trace: Trace;
  truth: GroundTruthTrace;
}

function run30Days(seed: number): string {
  const cfg = DEFAULT_SIM_CONFIG;
  const rng = createSeededRng(seed);
  const learner = drawLearner(rng, cfg);
  const plan = simulateAdherence(rng, 30, cfg.adherence);
  const facets: FacetFamily[] = ['meaning', 'meaning', 'meaning', 'context', 'word_meaning'];
  const items: Item[] = facets.map((facet, i) => ({
    id: `item-${i}`,
    facet,
    difficulty: drawItemDifficulty(rng, facet, cfg),
    trace: startTrace(START, { learningDay }),
    truth: startGroundTruth(START, cfg.memory),
  }));
  const log: unknown[] = [{ seed, ability: learner.ability, plan }];

  for (let day = 0; day < 30; day++) {
    if (plan[day] !== 'study') continue;
    let at = new Date(START.getTime() + day * DAY);
    for (const item of items) {
      // Day 0 is the lesson day; afterwards only due traces are shown. At most 3 prompts per session.
      for (let n = 0; n < 3; n++) {
        if (day > 0 && n === 0 && item.trace.dueAt.getTime() > at.getTime()) break;
        const mode = item.trace.step;
        const recall = recallProbability(item.truth, at, { difficulty: item.difficulty });
        const result = simulateAnswer(
          rng,
          mode === 'mc' ? { mode, recall, k: MC_CHOICES } : { mode, recall },
          cfg,
        );
        const latencyMs = drawLatencyMs(rng, mode, cfg.latency);
        const grade = gradeAnswer({ result, hinted: false, attempt: 1 });
        const outcome = applyAnswer(
          item.trace,
          { mode, grade, at },
          { family: item.facet, learningDay },
        );
        item.truth = reviewGroundTruth(
          item.truth,
          { correct: result === 'correct', at, difficulty: item.difficulty },
          { ...cfg.memory, a: learner.ability },
        );
        item.trace = outcome.trace;
        log.push({
          day,
          id: item.id,
          mode,
          recall,
          result,
          latencyMs,
          grade,
          trace: outcome.trace,
        });
        at = new Date(at.getTime() + Math.round(latencyMs));
        // Learning flow: after a correct MC the typed step follows in the same session.
        if (!(mode === 'mc' && grade === 'good')) break;
      }
    }
  }
  return JSON.stringify(log);
}

describe('30-day run through the W04-1 adapter (AC5)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('is byte-identical across two runs with the same seed', () => {
    const first = run30Days(20260105);
    const second = run30Days(20260105);
    expect(first.length).toBeGreaterThan(0);
    expect(second).toBe(first);
    // Something actually happened: answers were logged and some traces graduated.
    const entries = JSON.parse(first) as { trace?: Trace }[];
    expect(entries.length).toBeGreaterThan(10);
    expect(entries.some((e) => e.trace?.state === 'graduated')).toBe(true);
  });

  it('differs for a different seed', () => {
    expect(run30Days(1)).not.toBe(run30Days(2));
  });

  it('never reads the wall clock or Math.random', () => {
    const random = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random called');
    });
    const now = vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now called');
    });
    run30Days(7);
    expect(random).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
  });
});
