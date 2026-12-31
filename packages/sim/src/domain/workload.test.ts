import { createSeededRng } from '@kizuna/kernel';
import {
  applyAnswer,
  gradeAnswer,
  startTrace,
  type FacetFamily,
  type LearningDay,
  type Trace,
} from '@kizuna/memory';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayTime } from './day.js';
import { reviewGroundTruth, startGroundTruth } from './memory.js';
import {
  DEFAULT_WORKLOAD_CONFIG,
  LAUNCH_FACETS,
  gateVerdict,
  percentileMinutes,
  reviewTruthForDay,
  runWorkloadGate,
  simulateLearner,
  summariseLearner,
  type WorkloadConfig,
} from './workload.js';

// W04-3 AC3 (facet set config), AC4 (gate per Q3a, JSON summary, byte-identical per seed),
// AC6 (overloaded config fails), Test plan properties over whole simulated days, and the
// 3-learner, 30-day golden. Spec: platform §8.6 workload gate; drills §6.2 backlog guard.

const ALL_FACETS: readonly FacetFamily[] = [
  'meaning',
  'context',
  'word_meaning',
  'reading_on',
  'reading_kun',
  'recognition',
];
const GOAL_MS = 10 * 60_000;

/** Synthetic curriculum in the W04-6 snapshot shape; deterministic, no I/O. */
function makeCurriculum(n: number) {
  const lit = (i: number) => String.fromCodePoint(0x4e00 + i);
  const kanji = Array.from({ length: n }, (_, i) => ({
    literal: lit(i),
    order: i + 1,
    hasCoreOn: true,
    hasCoreKun: i % 2 === 0,
    coreReadings: [
      {
        id: `${lit(i)}:on:o`,
        kind: 'on' as const,
        kana: 'お',
        isPrimaryOfKind: true,
        words: [10_000 + i],
      },
      ...(i % 2 === 0
        ? [
            {
              id: `${lit(i)}:kun:k`,
              kind: 'kun' as const,
              kana: 'く',
              isPrimaryOfKind: true,
              words: i > 0 ? [20_000 + i] : [],
            },
          ]
        : []),
    ],
  }));
  const words = [
    ...kanji.map((k, i) => ({
      id: 10_000 + i,
      kanji: [k.literal],
      readings: [`${k.literal}:on:o`],
    })),
    ...kanji
      .filter((_, i) => i > 0 && i % 2 === 0)
      .map((k) => {
        const i = k.order - 1;
        return {
          id: 20_000 + i,
          kanji: [lit(i - 1), k.literal],
          readings: [`${lit(i - 1)}:on:o`, `${k.literal}:kun:k`],
        };
      }),
  ];
  return {
    format: 'kizuna-sim-curriculum@1' as const,
    release: { semver: '0.0.0', fingerprintSha256: '0'.repeat(64) },
    kanji,
    words,
  };
}

const SMALL = makeCurriculum(300);
const LARGE = makeCurriculum(2200);

const config = (over: Partial<WorkloadConfig>): WorkloadConfig => ({
  ...DEFAULT_WORKLOAD_CONFIG,
  ...over,
});

describe('config (AC3, Q1, Q3)', () => {
  it('defaults to the launch facet set', () => {
    expect([...LAUNCH_FACETS].sort()).toEqual(['context', 'meaning', 'word_meaning']);
    expect([...DEFAULT_WORKLOAD_CONFIG.facets].sort()).toEqual([
      'context',
      'meaning',
      'word_meaning',
    ]);
  });

  it('uses 10 new kanji a day (Q1a), a 10-minute goal, 180 days and 200 learners (Q3a)', () => {
    expect(DEFAULT_WORKLOAD_CONFIG.newLimit).toBe(10);
    expect(DEFAULT_WORKLOAD_CONFIG.goalMinutes).toBe(10);
    expect(DEFAULT_WORKLOAD_CONFIG.days).toBe(180);
    expect(DEFAULT_WORKLOAD_CONFIG.learners).toBe(200);
  });

  it('is deep-frozen so sweeps build new objects', () => {
    expect(Object.isFrozen(DEFAULT_WORKLOAD_CONFIG)).toBe(true);
    expect(Object.isFrozen(DEFAULT_WORKLOAD_CONFIG.facets)).toBe(true);
  });

  it('caps relearn at 2 steps per trace per day by default (stub-only, Q8 context)', () => {
    expect(DEFAULT_WORKLOAD_CONFIG.maxRelearnSteps).toBe(2);
  });
});

describe('reviewTruthForDay (Q8a: at most one lapse per trace per day)', () => {
  const T0 = new Date('2026-01-05T09:00:00.000Z');
  const at = (min: number) => new Date(T0.getTime() + 2 * 86_400_000 + min * 60_000);
  const params = { ...DEFAULT_WORKLOAD_CONFIG.sim.memory, a: 3 };
  // lapseFraction 0.3 (W04-2 default): 10 days → 3 days.
  const truth = { ...startGroundTruth(T0, DEFAULT_WORKLOAD_CONFIG.sim.memory), stability: 10 };

  it('applies the lapse (S × lapseFraction) on the first failure of the day', () => {
    const r = reviewTruthForDay(truth, { correct: false, at: at(0), difficulty: 0 }, params, false);
    expect(r.truth.stability).toBeCloseTo(3, 12);
    expect(r.lapsed).toBe(true);
  });

  it('leaves S unchanged on a second failure the same day', () => {
    const first = reviewTruthForDay(
      truth,
      { correct: false, at: at(0), difficulty: 0 },
      params,
      false,
    );
    const second = reviewTruthForDay(
      first.truth,
      { correct: false, at: at(2), difficulty: 0 },
      params,
      first.lapsed,
    );
    expect(second.truth.stability).toBe(first.truth.stability);
    expect(second.lapsed).toBe(true);
  });

  it('grows S by the normal rule on a correct relearn after the lapse', () => {
    const first = reviewTruthForDay(
      truth,
      { correct: false, at: at(0), difficulty: 0.2 },
      params,
      false,
    );
    const review = { correct: true, at: at(3), difficulty: 0.2 };
    const relearn = reviewTruthForDay(first.truth, review, params, true);
    expect(relearn.truth.stability).toBe(reviewGroundTruth(first.truth, review, params).stability);
    expect(relearn.lapsed).toBe(true);
  });

  it('matches reviewGroundTruth when no lapse happened yet today', () => {
    for (const correct of [true, false]) {
      const review = { correct, at: at(0), difficulty: 0.1 };
      expect(reviewTruthForDay(truth, review, params, false).truth.stability).toBe(
        reviewGroundTruth(truth, review, params).stability,
      );
    }
  });

  it('does not mutate its input', () => {
    const frozen = Object.freeze({ ...truth });
    expect(() =>
      reviewTruthForDay(frozen, { correct: false, at: at(0), difficulty: 0 }, params, false),
    ).not.toThrow();
    expect(frozen.stability).toBe(10);
  });
});

describe('summariseLearner (Q3a)', () => {
  type D = { adherence: 'study' | 'break' | 'long_break'; reviewMs: number; catchUp: boolean };
  const study = (minutes: number, catchUp = false): D => ({
    adherence: 'study',
    reviewMs: minutes * 60_000,
    catchUp,
  });
  const off = (kind: 'break' | 'long_break' = 'break'): D => ({
    adherence: kind,
    reviewMs: 0,
    catchUp: false,
  });

  it('passes with review time ≤ 10 min on exactly 90% of days studied', () => {
    const days = [...Array.from({ length: 9 }, () => study(9)), study(11), off(), off()];
    expect(summariseLearner(days, { goalMs: GOAL_MS })).toEqual({
      daysStudied: 10,
      daysWithinGoal: 9,
      catchUpDays: 0,
      passed: true,
    });
  });

  it('fails with review time ≤ 10 min on 80% of days studied', () => {
    const days = [...Array.from({ length: 8 }, () => study(9)), study(11), study(12)];
    const s = summariseLearner(days, { goalMs: GOAL_MS });
    expect(s.daysWithinGoal).toBe(8);
    expect(s.passed).toBe(false);
  });

  it('counts exactly 10 minutes as within goal', () => {
    const s = summariseLearner([study(10)], { goalMs: GOAL_MS });
    expect(s.daysWithinGoal).toBe(1);
    expect(s.passed).toBe(true);
  });

  const withBreak = (
    breakDays: number,
    catchUpAt: number,
    kind: 'break' | 'long_break' = 'break',
  ) => {
    // Days 0-4 study, then `breakDays` off, then study to day 29; catch-up on day `catchUpAt`.
    const days: D[] = [];
    for (let d = 0; d < 30; d++) {
      if (d >= 5 && d < 5 + breakDays) days.push(off(kind));
      else days.push(study(5, d === catchUpAt));
    }
    return days;
  };

  it('fails a learner with catch-up and no break before it', () => {
    const s = summariseLearner(withBreak(0, 3), { goalMs: GOAL_MS });
    expect(s.catchUpDays).toBe(1);
    expect(s.passed).toBe(false);
  });

  it('allows catch-up within 3 days after a break of ≥ 3 days', () => {
    // Break on days 5, 6, 7; days 8 and 10 are the 1st and 3rd days after it.
    expect(summariseLearner(withBreak(3, 8), { goalMs: GOAL_MS }).passed).toBe(true);
    expect(summariseLearner(withBreak(3, 10), { goalMs: GOAL_MS }).passed).toBe(true);
    // Long breaks count as breaks.
    expect(summariseLearner(withBreak(7, 12, 'long_break'), { goalMs: GOAL_MS }).passed).toBe(true);
  });

  it('fails catch-up after a break shorter than 3 days', () => {
    expect(summariseLearner(withBreak(2, 7), { goalMs: GOAL_MS }).passed).toBe(false);
  });

  it('fails catch-up more than 3 days after the break', () => {
    // Break on days 5-7; day 12 is the 5th day after it.
    expect(summariseLearner(withBreak(3, 12), { goalMs: GOAL_MS }).passed).toBe(false);
  });

  // Q6b: the grace is the first 3 *study* days back, not calendar days.
  /** 'S' study, 'B' short break, 'L' long break; catch-up on the listed day indices. */
  const pattern = (p: string, catchUpAt: readonly number[]): D[] =>
    [...p].map((c, d) =>
      c === 'S' ? study(5, catchUpAt.includes(d)) : off(c === 'L' ? 'long_break' : 'break'),
    );

  it('fails catch-up on the 4th study day back (Q6b)', () => {
    // Break 5-7; study days back are 8, 9, 10, 11.
    const days = pattern('SSSSSBBBSSSSSSSS', [11]);
    expect(summariseLearner(days, { goalMs: GOAL_MS }).passed).toBe(false);
  });

  it('counts study days, not calendar days, for the grace (Q6b)', () => {
    // 3-day break on 5-7, study on 8, a 2-day break on 9-10, study on 11 and 12.
    // Day 12 is the 3rd study day back (calendar day 5 after the break): allowed.
    const days = pattern('SSSSSBBBSBBSSSSS', [12]);
    expect(summariseLearner(days, { goalMs: GOAL_MS }).passed).toBe(true);
    // Day 13 is the 4th study day back: not allowed (the 2-day break does not restart the grace).
    expect(summariseLearner(pattern('SSSSSBBBSBBSSSSS', [13]), { goalMs: GOAL_MS }).passed).toBe(
      false,
    );
  });

  it('allows catch-up on each of the first 3 study days back after a long break (Q6b)', () => {
    const days = pattern('SSSSSLLLLLLLSSSSS', [12, 13, 14]);
    const s = summariseLearner(days, { goalMs: GOAL_MS });
    expect(s.catchUpDays).toBe(3);
    expect(s.passed).toBe(true);
  });
});

describe('percentileMinutes (Q7a: pooled studied days, nearest rank, 0.01 min)', () => {
  const min = (m: number) => m * 60_000;

  it('takes the nearest-rank percentile of review minutes', () => {
    const ten = [7, 3, 10, 1, 5, 9, 2, 8, 6, 4].map(min);
    // N = 10: p50 rank ceil(5) = 5 → 5 min; p90 rank ceil(9) = 9 → 9 min.
    expect(percentileMinutes(ten, 50)).toBe(5);
    expect(percentileMinutes(ten, 90)).toBe(9);
    // N = 3: p50 rank ceil(1.5) = 2; p90 rank ceil(2.7) = 3.
    expect(percentileMinutes([min(3), min(1), min(2)], 50)).toBe(2);
    expect(percentileMinutes([min(3), min(1), min(2)], 90)).toBe(3);
  });

  it('rounds to 0.01 minutes', () => {
    // 123,456 ms = 2.0576 min → 2.06; 100,000 ms = 1.6667 min → 1.67.
    expect(percentileMinutes([123_456], 50)).toBe(2.06);
    expect(percentileMinutes([100_000], 90)).toBe(1.67);
  });
});

describe('gateVerdict (Q3a: ≥ 90% of learners pass)', () => {
  it('passes at 180 of 200 and fails at 179 of 200', () => {
    expect(gateVerdict(180, 200)).toBe('pass');
    expect(gateVerdict(200, 200)).toBe('pass');
    expect(gateVerdict(179, 200)).toBe('fail');
    expect(gateVerdict(0, 3)).toBe('fail');
  });
});

// CPU-bound seeded properties: under CI load (W05-4's Testcontainers and pg-boss suites run in parallel) they can exceed 5 s.
describe('simulateLearner invariants (Test plan)', { timeout: 30_000 }, () => {
  const runs = (facets: readonly FacetFamily[]) =>
    fc.integer({ min: 1, max: 2 ** 31 - 1 }).map((seed) => ({
      seed,
      run: simulateLearner(createSeededRng(seed), config({ facets, days: 40 }), SMALL),
    }));

  it('never schedules a trace twice in a day outside relearn; relearn follows a failure that day', () => {
    fc.assert(
      fc.property(runs(ALL_FACETS), ({ run }) => {
        for (const day of run.days) {
          const seen = new Set<string>();
          const failed = new Set<string>();
          for (const item of day.items) {
            if (item.kind === 'relearn') {
              expect(failed.has(item.traceId)).toBe(true);
            } else {
              expect(seen.has(item.traceId)).toBe(false);
              seen.add(item.traceId);
            }
            if (!item.correct) failed.add(item.traceId);
          }
        }
      }),
      { numRuns: 8 },
    );
  });

  it('has 0 new items on catch-up days and no items on days off', () => {
    fc.assert(
      fc.property(runs(LAUNCH_FACETS), ({ run }) => {
        for (const day of run.days) {
          if (day.catchUp) {
            expect(day.newKanji).toEqual([]);
            expect(day.items.filter((i) => i.kind === 'lesson')).toEqual([]);
          }
          if (day.adherence !== 'study') expect(day.items).toEqual([]);
          expect(day.newKanji.length).toBeLessThanOrEqual(DEFAULT_WORKLOAD_CONFIG.newLimit);
        }
      }),
      { numRuns: 8 },
    );
  });

  it('starts no kanji lesson once the day has spent its 10-minute budget (Q5a)', () => {
    // Launch set: each kanji lesson is one `meaning` lesson item. Lessons spend their simulated
    // latency against the budget (total study time), so no lesson may start at or after the goal.
    fc.assert(
      fc.property(runs(LAUNCH_FACETS), ({ run }) => {
        for (const day of run.days) {
          let elapsed = 0;
          for (const item of day.items) {
            if (item.kind === 'lesson' && item.facet === 'meaning')
              expect(elapsed).toBeLessThan(GOAL_MS);
            elapsed += item.latencyMs;
          }
          const lessons = day.items.filter((i) => i.kind === 'lesson' && i.facet === 'meaning');
          expect(lessons).toHaveLength(day.newKanji.length);
        }
      }),
      { numRuns: 8 },
    );
  });

  it('starts no lesson (kanji or word) once the day has spent its budget (Q5a, Q9a)', () => {
    fc.assert(
      fc.property(runs(LAUNCH_FACETS), ({ run }) => {
        for (const day of run.days) {
          let elapsed = 0;
          for (const item of day.items) {
            if (item.kind === 'lesson') expect(elapsed).toBeLessThan(GOAL_MS);
            elapsed += item.latencyMs;
          }
        }
      }),
      { numRuns: 8 },
    );
  });

  it("makes a word's first prompt per facet a lesson, and only the first (Q9a)", () => {
    fc.assert(
      fc.property(runs(LAUNCH_FACETS), ({ run }) => {
        const seen = new Set<string>();
        let wordLessons = 0;
        for (const day of run.days) {
          for (const item of day.items) {
            if (item.facet !== 'context' && item.facet !== 'word_meaning') continue;
            expect(item.kind === 'lesson', `${item.traceId} first=${!seen.has(item.traceId)}`).toBe(
              !seen.has(item.traceId),
            );
            if (item.kind === 'lesson') wordLessons++;
            seen.add(item.traceId);
          }
        }
        // 40 days of 10 new kanji a day unlock words, so word lessons do happen.
        expect(wordLessons).toBeGreaterThan(0);
      }),
      { numRuns: 8 },
    );
  });

  it('keeps word lessons out of review time but in total study time (Q9a)', () => {
    fc.assert(
      fc.property(runs(LAUNCH_FACETS), ({ run }) => {
        for (const day of run.days) {
          const wordLessonMs = day.items
            .filter((i) => i.kind === 'lesson' && i.facet !== 'meaning')
            .reduce((sum, i) => sum + i.latencyMs, 0);
          const counted = day.items
            .filter((i) => i.kind !== 'lesson')
            .reduce((sum, i) => sum + i.latencyMs, 0);
          expect(day.reviewMs).toBe(counted);
          expect(day.totalMs).toBeGreaterThanOrEqual(day.reviewMs + wordLessonMs);
        }
      }),
      { numRuns: 5 },
    );
  });

  it('lapses ground truth at most once per trace per day; later failures leave S unchanged (Q8a)', () => {
    let repeats = 0;
    fc.assert(
      fc.property(runs(LAUNCH_FACETS), ({ run }) => {
        const last = new Map<string, number>();
        for (const day of run.days) {
          const lapsed = new Set<string>();
          for (const item of day.items) {
            expect(typeof item.truthStability).toBe('number');
            const before = last.get(item.traceId);
            if (before !== undefined && !item.correct && lapsed.has(item.traceId)) repeats++;
            if (before !== undefined && !item.correct) {
              if (lapsed.has(item.traceId)) expect(item.truthStability).toBe(before);
              else expect(item.truthStability).toBeLessThan(before);
            }
            // Any failure, the lesson included, is the day's one lapse for that trace.
            if (!item.correct) lapsed.add(item.traceId);
            last.set(item.traceId, item.truthStability);
          }
        }
      }),
      { numRuns: 8 },
    );
    // Same-day failures after a lapse do occur across these runs, so the check is not vacuous.
    expect(repeats).toBeGreaterThan(0);
  });

  it('gives lateDays to graduated reviews only: prompt time minus the due time before it (W09-6)', () => {
    // Independent replay of the scheduler: a trace starts at its lesson prompt, prompts follow each
    // other by their latency, and relearn steps move only the MC step of a Learning trace.
    const DAY_MS = 86_400_000;
    const DAY_START_MS = 4 * 3_600_000;
    const learningDay: LearningDay = (from, n) =>
      new Date((Math.floor((from.getTime() - DAY_START_MS) / DAY_MS) + n) * DAY_MS + DAY_START_MS);
    const start = Date.parse(DEFAULT_WORKLOAD_CONFIG.startAt);
    let reviews = 0;
    let fractional = 0;
    fc.assert(
      fc.property(runs(LAUNCH_FACETS), ({ run }) => {
        const traces = new Map<string, Trace>();
        for (const day of run.days) {
          let atMs = start + day.day * DAY_MS;
          for (const item of day.items) {
            const at = new Date(atMs);
            atMs += item.latencyMs;
            const trace = traces.get(item.traceId) ?? startTrace(at, { learningDay });
            if (item.kind === 'review') {
              const expected = (at.getTime() - trace.dueAt.getTime()) / DAY_MS;
              expect(item.lateDays).toBeCloseTo(expected, 9);
              reviews++;
              if (!Number.isInteger(item.lateDays)) fractional++;
            } else {
              expect(item.lateDays, item.kind).toBeNull();
            }
            const rated =
              item.kind !== 'relearn' || (trace.state === 'learning' && item.mode === 'mc');
            const grade = gradeAnswer({
              result: item.correct ? 'correct' : 'wrong',
              hinted: false,
              attempt: 1,
            });
            traces.set(
              item.traceId,
              rated
                ? applyAnswer(
                    trace,
                    { mode: item.mode, grade, at },
                    {
                      family: item.facet,
                      retention: DEFAULT_WORKLOAD_CONFIG.retention,
                      learningDay,
                    },
                  ).trace
                : trace,
            );
          }
        }
      }),
      { numRuns: 5 },
    );
    expect(reviews).toBeGreaterThan(0);
    // Not rounded to whole days.
    expect(fractional).toBeGreaterThan(0);
  });

  it('daily time is the sum of item latencies (Q2a)', () => {
    fc.assert(
      fc.property(runs(LAUNCH_FACETS), ({ run }) => {
        for (const day of run.days) {
          const t = dayTime(day.items);
          expect(day.reviewMs).toBe(t.reviewMs);
          expect(day.totalMs).toBe(t.totalMs);
        }
      }),
      { numRuns: 8 },
    );
  });

  it('introduces kanji once each, in curriculum order', () => {
    fc.assert(
      fc.property(runs(LAUNCH_FACETS), ({ run }) => {
        const introduced = run.days.flatMap((d) => [...d.newKanji]);
        expect(introduced).toEqual(SMALL.kanji.slice(0, introduced.length).map((k) => k.literal));
      }),
      { numRuns: 8 },
    );
  });

  it('uses only configured facets; recognition is MC with k ≥ 5 (AC3)', () => {
    fc.assert(
      fc.property(runs(LAUNCH_FACETS), ({ run }) => {
        for (const item of run.days.flatMap((d) => [...d.items]))
          expect(LAUNCH_FACETS).toContain(item.facet);
      }),
      { numRuns: 5 },
    );
    fc.assert(
      fc.property(runs(ALL_FACETS), ({ run }) => {
        for (const item of run.days.flatMap((d) => [...d.items])) {
          if (item.facet !== 'recognition') continue;
          expect(item.mode).toBe('mc');
          expect(item.choices).toBeGreaterThanOrEqual(5);
        }
      }),
      { numRuns: 5 },
    );
  });
});

describe('runWorkloadGate (AC4)', () => {
  afterEach(() => vi.restoreAllMocks());
  const small = config({ learners: 3, days: 30 });

  it('gives a byte-identical JSON summary for the same seed and a different one for another seed', () => {
    const a = runWorkloadGate(createSeededRng(42), small, SMALL);
    const b = runWorkloadGate(createSeededRng(42), small, SMALL);
    const c = runWorkloadGate(createSeededRng(43), small, SMALL);
    expect(a.json).toBe(b.json);
    expect(c.json).not.toBe(a.json);
  });

  it('never reads the wall clock or Math.random', () => {
    vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now called');
    });
    vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random called');
    });
    expect(() => runWorkloadGate(createSeededRng(1), small, SMALL)).not.toThrow();
  });

  it('summarises per learner and population consistently with the verdict', () => {
    const { summary, json, verdict } = runWorkloadGate(createSeededRng(7), small, SMALL);
    expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(summary)));
    expect(summary.learners).toHaveLength(3);
    for (const l of summary.learners) {
      expect(l.daysStudied).toBeLessThanOrEqual(30);
      expect(l.daysWithinGoal).toBeLessThanOrEqual(l.daysStudied);
      expect(l.catchUpDays).toBeLessThanOrEqual(l.daysStudied);
    }
    const passed = summary.learners.filter((l) => l.passed).length;
    expect(summary.passRate).toBe(passed / 3);
    expect(verdict).toBe(gateVerdict(passed, 3));
    expect(summary.verdict).toBe(verdict);
    expect(summary.p50DailyMinutes).toBeGreaterThanOrEqual(0);
    expect(summary.p90DailyMinutes).toBeGreaterThanOrEqual(summary.p50DailyMinutes);
    // Q7a: rounded to 0.01 min.
    for (const p of [summary.p50DailyMinutes, summary.p90DailyMinutes])
      expect(Math.round(p * 100) / 100).toBe(p);
    // Q3: the fully adherent learner (option b) is reported alongside.
    expect(summary.adherent.daysStudied).toBe(30);
  });

  it('reports recall in the summary and its JSON, byte-identical per seed (W09-6 AC2, AC4, AC5)', () => {
    const a = runWorkloadGate(createSeededRng(42), small, SMALL);
    const b = runWorkloadGate(createSeededRng(42), small, SMALL);
    expect(a.summary.format).toBe('kizuna-sim-workload@1');
    expect(a.summary.recall).toBeDefined();
    expect(a.summary.recall.due.answered).toBeGreaterThan(0);
    expect(a.summary.recall.stuck.items).toBeGreaterThan(0);
    const parsed = JSON.parse(a.json) as { recall: unknown };
    expect(parsed.recall).toEqual(a.summary.recall);
    expect(JSON.stringify(b.summary.recall)).toBe(JSON.stringify(a.summary.recall));
    expect(b.json).toBe(a.json);
  });

  it('matches the 3-learner, 30-day golden byte for byte', async () => {
    const { json } = runWorkloadGate(createSeededRng(20260302), small, SMALL);
    await expect(json).toMatchFileSnapshot('./__golden__/workload-3x30.json');
  });
});

describe('overloaded config (AC6)', () => {
  it('fails the gate with all facets on and 30 new kanji a day', () => {
    const overloaded = config({ facets: ALL_FACETS, newLimit: 30, learners: 10, days: 180 });
    const { verdict, summary } = runWorkloadGate(createSeededRng(2026), overloaded, LARGE);
    expect(verdict).toBe('fail');
    expect(summary.passRate).toBeLessThan(0.9);
  }, 120_000);
});
