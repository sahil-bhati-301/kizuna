import { setImmediate } from 'node:timers/promises';
import {
  BRAKE_SHARE,
  isPractice,
  LESSON_CARD_SECONDS,
  RETEACH_AFTER_DAYS,
  WORD_CARD_SECONDS,
} from '@kizuna/drills';
import { createSeededRng } from '@kizuna/kernel';
import {
  applyAnswer,
  FAMILY_PARAMS,
  gradeAnswer,
  reviewAt,
  startTrace,
  type FacetFamily,
  type LearningDay,
  type Trace,
} from '@kizuna/memory';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayTime, type DayItem } from './day.js';
import { reviewGroundTruth, startGroundTruth } from './memory.js';
import {
  DEFAULT_WORKLOAD_CONFIG,
  LAUNCH_FACETS,
  judgeGate,
  percentileMinutes,
  reviewTruthForDay,
  runWorkloadGate,
  simulateLearner,
  summariseLearner,
  type LearnerRun,
  type SimDay,
  type WorkloadConfig,
} from './workload.js';

// W04-3 AC3 (facet set config), AC4 (gate per Q3a, JSON summary, byte-identical per seed),
// AC6 (overloaded config fails), Test plan properties over whole simulated days, and the
// 3-learner, 30-day golden. Spec: platform §8.6 workload gate; drills §6.2 backlog guard.
// W09-4 AC2, AC3: the simulated day follows the app, checked against the app's own rules, and the
// gate judges time, recall and progress.
// W10-5 AC5: an item missed on three days in a row is taught again, as in the app.
// W10-2 AC4 and AC5: words unlock and take turns with kanji by the app's own rules.

// The simulations never pause by themselves, and a test process that is blocked for 60 s fails the run.
beforeEach(async () => {
  await setImmediate();
});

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

  it("uses the app's 5 new kanji a day (W09-4), a 10-minute goal, 180 days and 200 learners (Q3a)", () => {
    expect(DEFAULT_WORKLOAD_CONFIG.newLimit).toBe(5);
    expect(DEFAULT_WORKLOAD_CONFIG.goalMinutes).toBe(10);
    expect(DEFAULT_WORKLOAD_CONFIG.days).toBe(180);
    expect(DEFAULT_WORKLOAD_CONFIG.learners).toBe(200);
  });

  it('is deep-frozen so sweeps build new objects', () => {
    expect(Object.isFrozen(DEFAULT_WORKLOAD_CONFIG)).toBe(true);
    expect(Object.isFrozen(DEFAULT_WORKLOAD_CONFIG.facets)).toBe(true);
  });

  it('has no hard stop, and leaves the brake to the planner (W09-4)', () => {
    expect(DEFAULT_WORKLOAD_CONFIG.hardStop).toBe(false);
    expect(DEFAULT_WORKLOAD_CONFIG.brakeShare).toBeUndefined();
    expect(DEFAULT_WORKLOAD_CONFIG).not.toHaveProperty('maxRelearnSteps');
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

describe('judgeGate (W09-4 Q1a: time, recall and progress)', () => {
  /** `passed` of `n` learners pass; everybody met `kanji` kanji. */
  const learners = (passed: number, n: number, kanji = 390) =>
    Array.from({ length: n }, (_, i) => ({ passed: i < passed, kanjiIntroduced: kanji }));
  const met = (...kanji: number[]) =>
    kanji.map((kanjiIntroduced) => ({ passed: true, kanjiIntroduced }));

  it('returns each part with its value and its limit', () => {
    expect(judgeGate({ learners: learners(19, 20), recallShare: 0.87, days: 180 })).toEqual({
      time: { passed: true, learnersPassed: 19, passRate: 0.95, minPassRate: 0.9 },
      recall: { passed: true, share: 0.87, minShare: 0.8 },
      progress: { passed: true, medianKanji: 390, minKanji: 200 },
    });
  });

  it('time: passes with exactly 90% of the learners, fails below', () => {
    const time = (passed: number, n: number) =>
      judgeGate({ learners: learners(passed, n), recallShare: 0.87, days: 180 }).time;
    expect(time(9, 10).passed).toBe(true);
    expect(time(180, 200).passed).toBe(true);
    expect(time(179, 200).passed).toBe(false);
    expect(time(8, 10)).toMatchObject({ passed: false, learnersPassed: 8, passRate: 0.8 });
  });

  it('recall: passes with exactly 80%, fails below', () => {
    const recall = (recallShare: number) =>
      judgeGate({ learners: learners(10, 10), recallShare, days: 180 }).recall;
    expect(recall(0.8).passed).toBe(true);
    expect(recall(0.7999)).toEqual({ passed: false, share: 0.7999, minShare: 0.8 });
  });

  it('progress: passes when the middle learner met exactly 200 kanji in 180 days, fails below', () => {
    const progress = (...kanji: number[]) =>
      judgeGate({ learners: met(...kanji), recallShare: 0.87, days: 180 }).progress;
    expect(progress(900, 200, 10)).toEqual({ passed: true, medianKanji: 200, minKanji: 200 });
    expect(progress(900, 199, 900, 10, 10)).toMatchObject({ passed: false, medianKanji: 199 });
    // An even count: the mean of the two middle ones. Sorted as numbers, not as text.
    expect(progress(1000, 90, 300, 100)).toMatchObject({ passed: true, medianKanji: 200 });
    expect(progress(200, 199)).toMatchObject({ passed: false, medianKanji: 199.5 });
  });

  it('progress: the limit follows the number of days', () => {
    const progress = (kanji: number, days: number) =>
      judgeGate({ learners: met(kanji), recallShare: 0.87, days }).progress;
    expect(progress(100, 90)).toEqual({ passed: true, medianKanji: 100, minKanji: 100 });
    expect(progress(99, 90).passed).toBe(false);
    // 200 · 30 / 180 = 33.33…
    expect(progress(33, 30).passed).toBe(false);
    expect(progress(34, 30).passed).toBe(true);
    expect(progress(34, 30).minKanji).toBeCloseTo(33.3333, 4);
  });

  it('judges each part on its own', () => {
    const parts = (g: ReturnType<typeof judgeGate>) => [
      g.time.passed,
      g.recall.passed,
      g.progress.passed,
    ];
    const at = (passed: number, recallShare: number, kanji: number) =>
      parts(judgeGate({ learners: learners(passed, 10, kanji), recallShare, days: 180 }));
    expect(at(0, 0.87, 390)).toEqual([false, true, true]);
    expect(at(10, 0.35, 390)).toEqual([true, false, true]);
    expect(at(10, 0.87, 54)).toEqual([true, true, false]);
  });

  it('passes nothing without learners', () => {
    const { time, recall, progress } = judgeGate({ learners: [], recallShare: 0.87, days: 180 });
    expect([time.passed, recall.passed, progress.passed]).toEqual([false, false, false]);
    expect([time.passRate, progress.medianKanji]).toEqual([0, 0]);
  });
});

const DAY_MS = 86_400_000;
const DAY_START_MS = 4 * 3_600_000;
const START_MS = Date.parse(DEFAULT_WORKLOAD_CONFIG.startAt);
/** A learning day starts at 04:00 UTC in the simulation. */
const learningDay: LearningDay = (from, n) =>
  new Date((Math.floor((from.getTime() - DAY_START_MS) / DAY_MS) + n) * DAY_MS + DAY_START_MS);
/** A day's items carry no clock time. Lesson cards and the answer itself may shift it a little. */
const CLOCK_SLACK_MS = 5 * 60_000;

type Sim = WorkloadConfig['sim'];
/** Everybody the same: no spread in answer times or difficulty. */
const steady = (initialStability: number, over: Partial<Sim['latency']> = {}): Sim => {
  const { sim } = DEFAULT_WORKLOAD_CONFIG;
  return {
    ...sim,
    latency: {
      typed: { medianMs: 7000, sigma: 0 },
      mc: { medianMs: 4000, sigma: 0 },
      ...over,
    },
    item: { difficultyMean: 0 },
    memory: { ...sim.memory, initialStability },
  };
};
/** Never forgets, so every answer is right. */
const PERFECT = 1e6;
/** Forgets within the hour: right in the same session, wrong on any later day. */
const NEXT_DAY_GONE = 0.02;
/** Forgets within a second: every typed answer is wrong. */
const GONE_AT_ONCE = 1e-9;

/** One kanji and no words. */
const ONE = (() => {
  const one = makeCurriculum(1);
  const kanji = one.kanji.map((k) => ({
    ...k,
    coreReadings: k.coreReadings.map((r) => ({ ...r, words: [] })),
  }));
  return { ...one, kanji, words: [] };
})();

const answersOf = (day: SimDay) =>
  day.items.map(({ kind, mode, correct, practice }) => ({ kind, mode, correct, practice }));
const gradeOf = ({ correct }: Pick<DayItem, 'correct'>) =>
  gradeAnswer({ result: correct ? 'correct' : 'wrong', hinted: false, attempt: 1 });

/** Dates and S may differ by the clock slack only; everything else is equal. */
function expectSameTrace(actual: Trace, expected: Trace, name = '') {
  expect([actual.state, actual.step, actual.cameBack === true], name).toEqual([
    expected.state,
    expected.step,
    expected.cameBack === true,
  ]);
  expect(actual.memory === null, name).toBe(expected.memory === null);
  if (expected.state === 'learning') expect(actual.dueAt, name).toEqual(expected.dueAt);
  if (actual.memory === null || expected.memory === null) return;
  const [a, e] = [actual.memory, expected.memory];
  expect([a.reps, a.lapses], name).toEqual([e.reps, e.lapses]);
  expect(Math.abs(a.stability / e.stability - 1), `${name} stability`).toBeLessThan(0.01);
  expect(Math.abs(a.difficulty / e.difficulty - 1), `${name} difficulty`).toBeLessThan(0.01);
  const shift = Math.abs(a.lastReviewAt.getTime() - e.lastReviewAt.getTime());
  expect(shift, `${name} last review`).toBeLessThan(CLOCK_SLACK_MS);
}

/** The time of a card: 20 s for a kanji, 10 s for a word (`w<id>`). */
const cardMs = (itemId: string) => (itemId.startsWith('w') ? 10_000 : 20_000);
const itemIdOf = ({ traceId }: Pick<DayItem, 'traceId'>) => traceId.split(':')[0]!;

/**
 * Per study day: the kanji and words whose card was shown, because they were new or because one of
 * their questions had been missed first on three days in a row (W10-5), and those questions. Worked
 * out from the answers alone. A card starts the count again for every question of its kanji or word.
 */
function cardsOf(run: Pick<LearnerRun, 'days'>) {
  const missedInRow = new Map<string, number>();
  const met = new Set<string>();
  return run.days.map(({ items }) => {
    const again = new Set(
      items.map((i) => i.traceId).filter((id) => (missedInRow.get(id) ?? 0) >= 3),
    );
    const taught = new Set([...again].map((traceId) => itemIdOf({ traceId })));
    for (const id of missedInRow.keys())
      if (taught.has(itemIdOf({ traceId: id }))) missedInRow.set(id, 0);
    const fresh = new Set(items.map(itemIdOf).filter((id) => !met.has(id)));
    const typedToday = new Set<string>();
    for (const item of items) {
      const { traceId, mode, practice, correct } = item;
      met.add(itemIdOf(item));
      if (mode !== 'typed' || practice || typedToday.has(traceId)) continue;
      typedToday.add(traceId);
      missedInRow.set(traceId, correct ? 0 : (missedInRow.get(traceId) ?? 0) + 1);
    }
    return { fresh, taught, again };
  });
}

/** Runs the simulated answers through the app's own rules, checking what each one was asked for. */
function replay(run: LearnerRun, { retention }: Pick<WorkloadConfig, 'retention'>) {
  const traces = new Map<string, Trace>();
  const seen = { review: 0, learning: 0, lesson: 0, relearn: 0, reteach: 0, practice: 0 };
  const cards = cardsOf(run);
  for (const [n, day] of run.days.entries()) {
    const { fresh, taught, again } = cards[n]!;
    const shown = new Set<string>();
    const startMs = START_MS + day.day * DAY_MS;
    let atMs = startMs;
    /** The app decides from the states at the time the session is planned. */
    const planned = new Map(traces);
    const asked = new Set<string>();
    for (const item of day.items) {
      const name = `day ${day.day} ${item.traceId} ${item.mode}`;
      const itemId = itemIdOf(item);
      const isAgain = again.has(item.traceId);
      if ((fresh.has(itemId) || (taught.has(itemId) && isAgain)) && !shown.has(itemId)) {
        shown.add(itemId);
        atMs += cardMs(itemId);
      }
      const at = new Date(atMs);
      atMs += item.latencyMs;
      const before = planned.get(item.traceId);
      const graduated = before?.state === 'graduated';
      const question = `${item.traceId} ${item.mode}`;
      const repeat = asked.has(question);
      asked.add(question);
      const due = before && reviewAt(before, item.facet, retention, learningDay).getTime();

      const usual = graduated ? 'review' : 'learning';
      const first = due === undefined ? 'lesson' : usual;
      const other = repeat ? 'relearn' : first;
      // Also when the choice returns: the card has given the answer, so it says nothing of recall.
      expect(item.kind, name).toBe(isAgain && item.mode === 'mc' ? 'reteach' : other);
      const practice = isPractice({ graduated }, { repeat });
      expect(item.practice, name).toBe(practice);
      if (due !== undefined) expect(due, name).toBeLessThanOrEqual(startMs + CLOCK_SLACK_MS);
      if (item.kind === 'review') {
        const late = (at.getTime() - due!) / DAY_MS;
        expect(Math.abs(item.lateDays! - late), name).toBeLessThan((2 * CLOCK_SLACK_MS) / DAY_MS);
      } else expect(item.lateDays, name).toBeNull();

      seen[item.kind]++;
      if (practice) seen.practice++;
      const trace = traces.get(item.traceId) ?? startTrace(at, { learningDay });
      const answer = { mode: item.mode, grade: gradeOf(item), at, practice };
      const context = { family: item.facet, retention, learningDay };
      traces.set(item.traceId, applyAnswer(trace, answer, context).trace);
    }
  }
  return { traces, seen };
}

describe('an item missed on three days in a row, by hand (W10-5 AC5)', () => {
  /** One word written with one kanji. */
  const WORD = (() => {
    const one = makeCurriculum(1);
    return { ...one, words: one.words.slice(0, 1) };
  })();
  const simulate = (sim: Sim, days: number, curriculum: typeof ONE | typeof WORD = ONE) =>
    simulateLearner(createSeededRng(5), config({ days, sim }), curriculum, { adherent: true });
  const withStrength = (sim: Sim, reteachStrength: number): Sim => ({
    ...sim,
    memory: { ...sim.memory, reteachStrength },
  });
  const askedOn = (run: LearnerRun, test: (i: DayItem) => boolean = () => true) =>
    run.days.flatMap((d) => (d.items.some(test) ? [d.day] : []));
  const latencies = ({ items }: SimDay) => items.reduce((sum, i) => sum + i.latencyMs, 0);

  it('in Learning: the card and the choice, then the typed question; again after three more', () => {
    expect(RETEACH_AFTER_DAYS).toBe(3);
    // Every typed answer is wrong: back the next day, and from then on after two days (Q4a).
    const run = simulate(steady(GONE_AT_ONCE), 12);
    expect(askedOn(run)).toEqual([0, 1, 3, 5, 7, 9, 11]);
    // Missed on days 0, 1 and 3; then on 5, 7 and 9.
    expect(askedOn(run, (i) => i.kind === 'reteach')).toEqual([5, 11]);
    for (const n of [1, 3, 7, 9])
      expect(answersOf(run.days[n]!)).toEqual([
        { kind: 'learning', mode: 'typed', correct: false, practice: false },
        { kind: 'relearn', mode: 'typed', correct: false, practice: false },
      ]);
    for (const n of [5, 11]) {
      const { items } = run.days[n]!;
      expect(items[0]).toMatchObject({ kind: 'reteach', mode: 'mc', choices: 4, lateDays: null });
      expect(items.filter((i) => i.kind === 'reteach')).toHaveLength(1);
      expect(answersOf(run.days[n]!).filter((i) => i.mode === 'typed')).toEqual([
        { kind: 'learning', mode: 'typed', correct: false, practice: false },
        { kind: 'relearn', mode: 'typed', correct: false, practice: false },
      ]);
      expect(run.days[n]!.newKanji).toEqual([]);
      // The card of 20 s is review time.
      expect(run.days[n]!.reviewMs).toBe(latencies(run.days[n]!) + 20_000);
      expect(run.days[n]!.totalMs).toBe(latencies(run.days[n]!) + 20_000);
    }
    expect(run.days[7]!.reviewMs).toBe(14_000);
  });

  it('graduated: the choice comes first and does not count, the typed question is the review', () => {
    const run = simulate(steady(NEXT_DAY_GONE), 30);
    const [first] = askedOn(run, (i) => i.kind === 'reteach');
    const missed = askedOn(run, (i) => i.kind === 'review' && !i.correct).filter((d) => d < first!);
    expect(missed).toHaveLength(3);
    // The next day it is asked is the one it is taught again.
    expect(askedOn(run).filter((d) => d > missed[2]!)[0]).toBe(first);
    const { items } = run.days[first!]!;
    expect(items.map((i) => [i.kind, i.mode])).toEqual([
      ['reteach', 'mc'],
      ['review', 'typed'],
    ]);
    expect(items[0]!.lateDays).toBeNull();
    expect(items[1]!.lateDays).toBeGreaterThan(0);
    // Three misses and right on two days since: the choice is no review.
    const { trace } = simulate(steady(NEXT_DAY_GONE), first! + 1).traces[0]!;
    expect(trace.memory!.reps).toBe(5);
  });

  describe('the hidden memory', () => {
    const sim = steady(NEXT_DAY_GONE);
    const DAYS = 30;
    const first = (run: LearnerRun) =>
      run.days.flatMap((d) => d.items.filter((i) => i.kind === 'reteach'))[0]!;
    const run = (strength: number) => simulate(withStrength(sim, strength), DAYS);

    it('starts again at the given share of the first strength', () => {
      // 0.02 days at first. Within seconds of the card an answer hardly changes it.
      for (const strength of [0.5, 1]) {
        const { correct, truthStability } = first(run(strength));
        expect(correct).toBe(true);
        expect(truthStability / (strength * NEXT_DAY_GONE)).toBeGreaterThan(0.95);
        expect(truthStability / (strength * NEXT_DAY_GONE)).toBeLessThan(1.1);
      }
      expect(sim.memory.reteachStrength).toBe(0.5);
      expect(first(simulate(sim, DAYS))).toEqual(first(run(0.5)));
    });

    it('stays as it is with a strength of 0, or when it is stronger already', () => {
      // Three misses leave 0.02 × 0.3³ = 0.00054 days.
      const none = run(0);
      expect(first(none).truthStability).toBeLessThan(0.002);
      expect(run(0.001)).toEqual(none);
    });

    it('changes nothing before the card', () => {
      const [a, b] = [run(0), run(1)];
      const until = a.days.findIndex((d) => d.items.some((i) => i.kind === 'reteach'));
      expect(until).toBeGreaterThan(0);
      expect(b.days.slice(0, until)).toEqual(a.days.slice(0, until));
    });
  });

  it('a word reading: its card of 10 s, then only the typed question', () => {
    const base = steady(PERFECT);
    // Only the reading is forgotten: 10⁶ days × e^(−17.7) are about half an hour.
    const sim = { ...base, facetDifficulty: { ...base.facetDifficulty, context: 17.7 } };
    const run = simulate(sim, 40, WORD);
    const isReading = (i: DayItem) => i.facet === 'context';
    const asked = askedOn(run, isReading);
    // New on its first day; missed on the next three; then taught again.
    const [started, , , , again] = asked;
    const day = run.days[again!]!;
    expect(day.items.filter(isReading).map((i) => [i.kind, i.mode, i.correct])).toEqual([
      ['review', 'typed', true],
    ]);
    // Right on the first day, else 10⁶ × 0.3³ = 27,000 days; half of the first strength is more.
    expect(run.days[asked[3]!]!.items.filter(isReading)[0]!.truthStability).toBeCloseTo(27_000, 0);
    expect(day.items.find(isReading)!.truthStability).toBeCloseTo(500_000, 0);
    expect(day.reviewMs).toBe(latencies(day) + 10_000);
    expect(day.totalMs).toBe(day.reviewMs);

    // The new word has one card for both its questions, which is study time and no review time.
    const isNew = (i: DayItem) => i.kind === 'lesson';
    const first = run.days[started!]!;
    expect(new Set(first.items.filter(isNew).map((i) => i.facet))).toEqual(
      new Set(['context', 'word_meaning']),
    );
    expect(first.totalMs).toBe(latencies(first) + 10_000);
    expect(first.reviewMs).toBe(
      first.items.filter((i) => !isNew(i)).reduce((sum, i) => sum + i.latencyMs, 0),
    );
    // Without a card, the time is that of the answers.
    const missed = run.days[asked[2]!]!;
    expect(missed.totalMs).toBe(latencies(missed));
  });
});

describe('new words, by the rules of the app (W10-2 AC5)', { timeout: 60_000 }, () => {
  const simulate = (
    curriculum: ReturnType<typeof makeCurriculum>,
    over: Partial<WorkloadConfig>,
    sim = steady(PERFECT),
  ) =>
    simulateLearner(createSeededRng(5), config({ sim, ...over }), curriculum, { adherent: true });
  /** The kanji and words (`w<id>`) that start on a day, each once. */
  const startedOn = (day: SimDay) => [
    ...new Set(day.items.filter((i) => i.kind === 'lesson').map(itemIdOf)),
  ];

  it('a word starts in the first session after its kanji reach three days', () => {
    const base = makeCurriculum(1);
    const one = { ...base, words: base.words.slice(0, 1) };
    const { days } = simulate(one, { days: 40 });
    const started = days.findIndex((d) => startedOn(d).includes('w10000'));
    expect(started).toBeGreaterThan(0);
    /** Of the meaning, after so many days: a shorter run is the same up to there. */
    const stabilityAfter = (n: number) =>
      simulate(one, { days: n }).traces.find((t) => t.facet === 'meaning')!.trace.memory!.stability;
    expect(stabilityAfter(started)).toBeGreaterThanOrEqual(3);
    expect(stabilityAfter(started - 1)).toBeLessThan(3);
  });

  it('every word of the snapshot can unlock, in its order', () => {
    // Three words with one kanji, none of them listed under a reading; one new thing a day.
    const base = makeCurriculum(1);
    const kanji = base.kanji.map((k) => ({
      ...k,
      coreReadings: k.coreReadings.map((r) => ({ ...r, words: [] })),
    }));
    const word = base.words[0]!;
    const words = [30, 10, 20].map((id) => ({ ...word, id }));
    const { days } = simulate({ ...base, kanji, words }, { days: 60, goalMinutes: 1 });
    expect(days.flatMap(startedOn)).toEqual(['一', 'w30', 'w10', 'w20']);
  });

  it('with room for one new thing a day, kanji and words take turns', () => {
    const { days } = simulate(SMALL, { days: 60, goalMinutes: 1 });
    const started = days.map(startedOn);
    for (const today of started) expect(today.length).toBeLessThanOrEqual(1);
    const kinds = started.flat().map((id) => (id.startsWith('w') ? 'word' : 'kanji'));
    // At first no word waits. From the first one on, no kind has two turns more than the other.
    const inTurn = kinds.slice(kinds.indexOf('word') - 1);
    expect(inTurn.length).toBeGreaterThan(5);
    expect(inTurn).toEqual(inTurn.map((_, i) => (i % 2 === 0 ? 'kanji' : 'word')));
  });

  it('a word takes both its items at once, and nothing more than once', () => {
    const runs = [simulate(SMALL, { days: 60 }), simulate(SMALL, { days: 60, newLimit: 2 })];
    for (const { days } of runs) {
      const seen = new Set<string>();
      for (const day of days)
        for (const id of startedOn(day)) {
          expect(seen, id).not.toContain(id);
          seen.add(id);
          const facets = day.items.filter((i) => itemIdOf(i) === id).map((i) => i.facet);
          const all = id.startsWith('w') ? ['context', 'word_meaning'] : ['meaning'];
          expect([...new Set(facets)].sort(), id).toEqual(all);
        }
      expect([...seen].filter((id) => id.startsWith('w')).length).toBeGreaterThan(20);
    }
  });

  it('with no new kanji left for the day, words go on', () => {
    const kanjiAndWords = simulate(SMALL, { days: 60, newLimit: 1 }).days.map((d) => {
      const started = startedOn(d);
      return [d.newKanji.length, started.length - d.newKanji.length] as const;
    });
    for (const [kanji] of kanjiAndWords) expect(kanji).toBeLessThanOrEqual(1);
    expect(kanjiAndWords.some(([, words]) => words >= 2)).toBe(true);
  });

  it('a missed question does not come back next to a related one (AC4)', () => {
    const { sim } = DEFAULT_WORKLOAD_CONFIG;
    const forgetful = { ...sim, memory: { ...sim.memory, initialStability: 0.5 } };
    const { days } = simulate(SMALL, { days: 120 }, forgetful);
    const kanjiOf = new Map(SMALL.words.map((w) => [`w${w.id}`, w.kanji]));
    const isRelated = (a: DayItem, b: DayItem) => {
      const [x, y] = [itemIdOf(a), itemIdOf(b)];
      return x === y || !!kanjiOf.get(x)?.includes(y) || !!kanjiOf.get(y)?.includes(x);
    };
    let [repeats, near] = [0, 0];
    for (const { items } of days)
      items.forEach((item, i) => {
        // Close to the end there may be no other place.
        if (item.kind !== 'relearn' || i > items.length - 6) return;
        repeats++;
        // A choice may stand right before its typed question, as in the plan.
        const beside = [items[i - 1]!, items[i + 1]!].filter((o) => o.traceId !== item.traceId);
        if (beside.some((other) => isRelated(other, item))) near++;
      });
    expect(repeats).toBeGreaterThan(500);
    // Nine of them without the rule.
    expect(near).toBe(0);
  });
});

describe('one item, by hand (W09-4 AC2)', () => {
  const simulate = (initialStability: number, days: number) =>
    simulateLearner(createSeededRng(5), config({ days, sim: steady(initialStability) }), ONE, {
      adherent: true,
    });
  const context = { family: 'meaning' as const, retention: 0.9, learningDay };
  const T0 = new Date(START_MS);
  const chosen = applyAnswer(
    startTrace(T0, { learningDay }),
    { mode: 'mc', grade: 'good', at: T0 },
    context,
  ).trace;
  const learnt = applyAnswer(
    chosen,
    { mode: 'typed', grade: 'good', at: new Date(START_MS + 4000) },
    context,
  ).trace;

  it('a new kanji: its card, the choice and the typed question in one session', () => {
    const run = simulate(PERFECT, 1);
    expect(run.days[0]!.newKanji).toEqual(['一']);
    expect(answersOf(run.days[0]!)).toEqual([
      { kind: 'lesson', mode: 'mc', correct: true, practice: false },
      { kind: 'lesson', mode: 'typed', correct: true, practice: false },
    ]);
    // 4 s + 7 s + a card of 20 s. A lesson is no review time.
    expect(run.days[0]!.totalMs).toBe(31_000);
    expect(run.days[0]!.reviewMs).toBe(0);

    expect(run.traces.map(({ id, facet }) => [id, facet])).toEqual([['一:meaning', 'meaning']]);
    const { trace } = run.traces[0]!;
    expect(trace.state).toBe('graduated');
    // The first right typed answer: S is the third FSRS-6 weight.
    expect(FAMILY_PARAMS.meaning.w[2]).toBeCloseTo(2.3065, 4);
    expect(trace.memory!.stability).toBeCloseTo(2.3065, 4);
    expect(trace.memory).toMatchObject({ reps: 1, lapses: 0 });
    expectSameTrace(trace, learnt);
  });

  it('a missed review: asked on its day, repeated once as practice, which changes nothing', () => {
    const run = simulate(NEXT_DAY_GONE, 4);
    // S = 2.31 days from day 0, 9:00: due on day 2 in the evening, so asked on day 3.
    expect(run.days.map((d) => d.items.length)).toEqual([2, 0, 0, 2]);
    expect(answersOf(run.days[3]!)).toEqual([
      { kind: 'review', mode: 'typed', correct: false, practice: false },
      { kind: 'relearn', mode: 'typed', correct: true, practice: true },
    ]);
    // 3 − 2.3065 days late.
    expect(run.days[3]!.items[0]!.lateDays).toBeCloseTo(0.6935, 2);
    expect(run.days[3]!.reviewMs).toBe(14_000);
    expect(run.days[3]!.totalMs).toBe(14_000);

    const missed = applyAnswer(
      learnt,
      { mode: 'typed', grade: 'again', at: new Date(START_MS + 3 * DAY_MS) },
      context,
    ).trace;
    const { trace } = run.traces[0]!;
    expect(trace.memory!.lapses).toBe(1);
    expect(trace.memory!.reps).toBe(2);
    expectSameTrace(trace, missed);
  });

  it('a new kanji missed when typed: the repeat counts, and it comes back the next day', () => {
    const run = simulate(GONE_AT_ONCE, 1);
    const typed = answersOf(run.days[0]!).filter((i) => i.mode === 'typed');
    expect(typed).toEqual([
      { kind: 'lesson', mode: 'typed', correct: false, practice: false },
      { kind: 'relearn', mode: 'typed', correct: false, practice: false },
    ]);
    const wrongAt = (trace: Trace, ms: number) =>
      applyAnswer(trace, { mode: 'typed', grade: 'again', at: new Date(START_MS + ms) }, context)
        .trace;
    const { trace } = run.traces[0]!;
    expect(trace.state).toBe('learning');
    expect(trace.dueAt).toEqual(new Date('2026-01-06T04:00:00.000Z'));
    expectSameTrace(trace, wrongAt(wrongAt(chosen, 4000), 11_000));
  });
});

// CPU-bound seeded properties: under CI load (W05-4's Testcontainers and pg-boss suites run in parallel) they can exceed 5 s.
describe('simulateLearner invariants (Test plan)', { timeout: 60_000 }, () => {
  const seeds = fc.integer({ min: 1, max: 2 ** 31 - 1 });
  const runs = (over: Partial<WorkloadConfig> = {}, options: { adherent?: boolean } = {}) =>
    seeds.map((seed) => ({
      seed,
      run: simulateLearner(createSeededRng(seed), config({ days: 40, ...over }), SMALL, options),
    }));
  /** Misses often, so repeats, practice and items taught again are common. */
  const FORGETFUL: Sim = {
    ...DEFAULT_WORKLOAD_CONFIG.sim,
    memory: { ...DEFAULT_WORKLOAD_CONFIG.sim.memory, initialStability: 0.05 },
  };
  /** Forgets within minutes, so many new items stay in Learning. */
  const FLEETING: Sim = {
    ...FORGETFUL,
    memory: { ...FORGETFUL.memory, initialStability: 0.002 },
  };
  const perfect = (over: Partial<WorkloadConfig> = {}, latency?: Partial<Sim['latency']>) =>
    simulateLearner(
      createSeededRng(11),
      config({ days: 20, sim: steady(PERFECT, latency), ...over }),
      SMALL,
      { adherent: true },
    );
  const kanjiMet = (run: LearnerRun) => run.days.reduce((n, d) => n + d.newKanji.length, 0);

  it("ends with the states that the app's own rules give for the same answers (W09-4 AC2)", () => {
    const seen = { review: 0, learning: 0, lesson: 0, relearn: 0, reteach: 0, practice: 0 };
    const variants = fc.record({
      seed: seeds,
      hardStop: fc.boolean(),
      retention: fc.constantFrom(0.85, 0.9),
      sim: fc.constantFrom(DEFAULT_WORKLOAD_CONFIG.sim, FORGETFUL, FLEETING),
    });
    fc.assert(
      fc.property(variants, ({ seed, ...over }) => {
        const c = config({ days: 40, ...over });
        const run = simulateLearner(createSeededRng(seed), c, SMALL);
        const expected = replay(run, c);
        expect(run.traces.map((t) => t.id).sort()).toEqual([...expected.traces.keys()].sort());
        const facets = new Map(run.days.flatMap((d) => d.items.map((i) => [i.traceId, i.facet])));
        for (const { id, facet, trace } of run.traces) {
          expect(facet).toBe(facets.get(id));
          expectSameTrace(trace, expected.traces.get(id)!, id);
        }
        for (const [k, n] of Object.entries(expected.seen)) seen[k as keyof typeof seen] += n;
      }),
      { numRuns: 10 },
    );
    // Not vacuous: every kind of answer occurs.
    for (const [kind, n] of Object.entries(seen)) expect(n, kind).toBeGreaterThan(0);
  });

  it('asks nothing twice a day except repeats of a miss; a typed question returns once', () => {
    let missedTwice = 0;
    fc.assert(
      fc.property(runs({ facets: ALL_FACETS, sim: FORGETFUL }), ({ run }) => {
        for (const day of run.days) {
          const last = new Map<string, DayItem>();
          const typedRepeats = new Map<string, number>();
          for (const item of day.items) {
            const question = `${item.traceId} ${item.mode}`;
            const before = last.get(question);
            last.set(question, item);
            if (item.kind !== 'reteach')
              expect(item.kind === 'relearn', question).toBe(before !== undefined);
            if (before) expect(before.correct, question).toBe(false);
            if (item.kind !== 'relearn' || item.mode !== 'typed') continue;
            const n = (typedRepeats.get(question) ?? 0) + 1;
            typedRepeats.set(question, n);
            expect(n, question).toBe(1);
          }
          // No hard stop: a choice returns until it is right, a missed typed question once.
          for (const [question, item] of last) {
            if (item.mode === 'mc') expect(item.correct, question).toBe(true);
            else if (!item.correct) {
              expect(item.kind, question).toBe('relearn');
              missedTwice++;
            }
          }
        }
      }),
      { numRuns: 5 },
    );
    expect(missedTwice).toBeGreaterThan(0);
  });

  it('asks a new item as a choice and then typed, a word in context only typed', () => {
    const facets = new Set<string>();
    fc.assert(
      fc.property(runs(), ({ run }) => {
        const known = new Set<string>();
        for (const day of run.days) {
          const modes = new Map<string, string[]>();
          for (const item of day.items) {
            if (item.kind !== 'lesson') continue;
            expect(known.has(item.traceId), item.traceId).toBe(false);
            facets.add(item.facet);
            modes.set(item.traceId, [...(modes.get(item.traceId) ?? []), item.mode]);
          }
          for (const { traceId, facet } of day.items) {
            known.add(traceId);
            const asked = modes.get(traceId);
            if (asked) expect(asked).toEqual(facet === 'context' ? ['typed'] : ['mc', 'typed']);
          }
        }
      }),
      { numRuns: 5 },
    );
    expect([...facets].sort()).toEqual([...LAUNCH_FACETS].sort());
  });

  it('has 0 new items on catch-up days and no items on days off', () => {
    fc.assert(
      fc.property(runs(), ({ run }) => {
        for (const day of run.days) {
          if (day.catchUp) {
            expect(day.newKanji).toEqual([]);
            expect(day.items.filter((i) => i.kind === 'lesson')).toEqual([]);
          }
          if (day.adherence !== 'study') {
            expect(day.items).toEqual([]);
            expect(day.totalMs).toBe(0);
          }
          expect(day).not.toHaveProperty('capacity');
        }
      }),
      { numRuns: 5 },
    );
  });

  it('introduces kanji once each, in curriculum order, each with its lesson that day', () => {
    fc.assert(
      fc.property(runs({}), ({ run }) => {
        const introduced = run.days.flatMap((d) => [...d.newKanji]);
        expect(introduced).toEqual(SMALL.kanji.slice(0, introduced.length).map((k) => k.literal));
        for (const day of run.days) {
          const lessons = day.items.filter((i) => i.kind === 'lesson' && i.facet === 'meaning');
          expect(new Set(lessons.map((i) => i.traceId))).toEqual(
            new Set(day.newKanji.map((k) => `${k}:meaning`)),
          );
        }
      }),
      { numRuns: 5 },
    );
  });

  it('starts at most `newLimit` kanji a day, and that many when there is time', () => {
    for (const newLimit of [0, 1, 3]) {
      const run = perfect({ newLimit });
      for (const day of run.days) expect(day.newKanji.length).toBeLessThanOrEqual(newLimit);
      expect(run.days[0]!.newKanji).toHaveLength(newLimit);
    }
    expect(perfect({ newLimit: 0 }).days.flatMap((d) => d.items)).toEqual([]);
  });

  it('does not count words towards the limit', () => {
    const run = perfect({ newLimit: 1 });
    const wordsOn = (day: SimDay) =>
      new Set(
        day.items.filter((i) => i.kind === 'lesson' && i.facet !== 'meaning').map((i) => i.traceId),
      ).size;
    // Both facets of a word are new on one day, and a kanji as well.
    expect(run.days.some((d) => d.newKanji.length === 1 && wordsOn(d) >= 2)).toBe(true);
  });

  it("plans with the learner's own speed, once there are 20 answers of a kind", () => {
    const over = { newLimit: 30 };
    const usual = perfect(over);
    const slow = perfect(over, { typed: { medianMs: 20_000, sigma: 0 } });
    const count = (run: LearnerRun) => run.days.reduce((n, d) => n + d.items.length, 0);
    // On the first day nobody has answers yet: the same plan.
    expect(slow.days[0]!.items).toHaveLength(usual.days[0]!.items.length);
    expect(count(slow)).toBeLessThan(count(usual));
    expect(kanjiMet(slow)).toBeLessThan(kanjiMet(usual));
  });

  it('leaves answers of more than 60 seconds out of the speed', () => {
    const over = { newLimit: 30, days: 8 };
    const usual = perfect(over);
    const away = perfect(over, { typed: { medianMs: 61_000, sigma: 0 } });
    const atLimit = perfect(over, { typed: { medianMs: 60_000, sigma: 0 } });
    // Every typed answer is too long to count, so the plan is as with the usual speeds.
    expect(away.days.map((d) => d.items.length)).toEqual(usual.days.map((d) => d.items.length));
    expect(kanjiMet(atLimit)).toBeLessThan(kanjiMet(away));
  });

  it("brakes at `brakeShare`; without it at the planner's own", () => {
    const met = (brakeShare?: number) =>
      perfect({ newLimit: 30, ...(brakeShare === undefined ? {} : { brakeShare }) });
    expect(kanjiMet(met(0.2))).toBeLessThan(kanjiMet(met(0.6)));
    expect(met()).toEqual(met(BRAKE_SHARE));
  });

  it('with a hard stop starts nothing once the time is used up; without one it finishes', () => {
    // 30 s for each typed answer: the first days, planned with 7 s, take far too long.
    const slow = { typed: { medianMs: 30_000, sigma: 0 } };
    const full = perfect({ newLimit: 30, days: 10 }, slow);
    const stopped = perfect({ newLimit: 30, days: 10, hardStop: true }, slow);
    expect(Math.max(...full.days.map((d) => d.totalMs))).toBeGreaterThan(GOAL_MS + 60_000);
    for (const day of stopped.days) {
      let elapsed = 0;
      for (const item of day.items) {
        expect(elapsed).toBeLessThan(GOAL_MS);
        elapsed += item.latencyMs;
      }
    }
    // What is left stays undone.
    expect(stopped.days[0]!.items.length).toBeLessThan(full.days[0]!.items.length);
  });

  it('daily time is the answer times and the cards: 20 s a kanji, 10 s a word (W10-5)', () => {
    expect([LESSON_CARD_SECONDS, WORD_CARD_SECONDS]).toEqual([20, 10]);
    const seen = { newWord: 0, kanjiAgain: 0, wordAgain: 0 };
    const variants = fc.oneof(runs(), runs({ sim: FORGETFUL }));
    const cardTime = (ids: ReadonlySet<string>) =>
      [...ids].reduce((sum, id) => sum + cardMs(id), 0);
    fc.assert(
      fc.property(variants, ({ run }) => {
        const cards = cardsOf(run);
        for (const [n, day] of run.days.entries()) {
          const { fresh, taught } = cards[n]!;
          const t = dayTime(day.items);
          // A card that is shown again is review time, a new one only study time.
          expect(day.reviewMs, `day ${n}`).toBe(t.reviewMs + cardTime(taught));
          expect(day.totalMs, `day ${n}`).toBe(t.totalMs + cardTime(taught) + cardTime(fresh));
          const isWord = (id: string) => id.startsWith('w');
          seen.newWord += [...fresh].filter(isWord).length;
          seen.wordAgain += [...taught].filter(isWord).length;
          seen.kanjiAgain += [...taught].filter((id) => !isWord(id)).length;
        }
      }),
      { numRuns: 8 },
    );
    for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(0);
  });

  it('teaches an item again exactly when it was missed on three days in a row (W10-5 AC5)', () => {
    let taughtAgain = 0;
    fc.assert(
      fc.property(fc.oneof(runs(), runs({ sim: FORGETFUL })), ({ run }) => {
        const cards = cardsOf(run);
        for (const [n, day] of run.days.entries())
          for (const traceId of new Set(day.items.map((i) => i.traceId))) {
            const asked = day.items.filter((i) => i.traceId === traceId);
            const isAgain = cards[n]!.again.has(traceId) && asked[0]!.facet !== 'context';
            const choices = asked.filter((i) => i.mode === 'mc').length;
            const reteach = asked.filter((i) => i.kind === 'reteach').length;
            expect(reteach, traceId).toBe(isAgain ? choices : 0);
            if (!isAgain) continue;
            taughtAgain++;
            // The choice first, until it is right; then the typed question.
            expect(asked[0]).toMatchObject({ kind: 'reteach', mode: 'mc' });
            const typed = asked.findIndex((i) => i.mode === 'typed');
            expect(asked[typed - 1], traceId).toMatchObject({ mode: 'mc', correct: true });
            expect(['review', 'learning']).toContain(asked[typed]!.kind);
          }
      }),
      { numRuns: 8 },
    );
    expect(taughtAgain).toBeGreaterThan(20);
  });

  it('lapses ground truth at most once per trace per day; later failures leave S unchanged (Q8a)', () => {
    let repeats = 0;
    // Teaching again would raise S in between (W10-5).
    const sim = { ...FORGETFUL, memory: { ...FORGETFUL.memory, reteachStrength: 0 } };
    fc.assert(
      fc.property(runs({ sim }), ({ run }) => {
        const last = new Map<string, number>();
        for (const day of run.days) {
          const lapsed = new Set<string>();
          for (const item of day.items) {
            const before = last.get(item.traceId);
            if (before !== undefined && !item.correct) {
              if (lapsed.has(item.traceId)) {
                repeats++;
                expect(item.truthStability).toBe(before);
              } else expect(item.truthStability).toBeLessThan(before);
            }
            // Any failure, the lesson included, is the day's one lapse for that trace.
            if (!item.correct) lapsed.add(item.traceId);
            last.set(item.traceId, item.truthStability);
          }
        }
      }),
      { numRuns: 5 },
    );
    // Same-day failures after a lapse do occur across these runs, so the check is not vacuous.
    expect(repeats).toBeGreaterThan(0);
  });

  it('uses only configured facets; recognition is MC with k ≥ 5 (AC3)', () => {
    fc.assert(
      fc.property(runs(), ({ run }) => {
        for (const item of run.days.flatMap((d) => [...d.items]))
          expect(LAUNCH_FACETS).toContain(item.facet);
      }),
      { numRuns: 3 },
    );
    let recognition = 0;
    fc.assert(
      fc.property(runs({ facets: ALL_FACETS }), ({ run }) => {
        for (const item of run.days.flatMap((d) => [...d.items])) {
          if (item.facet !== 'recognition') continue;
          recognition++;
          expect(item.mode).toBe('mc');
          expect(item.choices).toBeGreaterThanOrEqual(5);
        }
      }),
      { numRuns: 3 },
    );
    expect(recognition).toBeGreaterThan(0);
  });
});

describe('runWorkloadGate (AC4)', { timeout: 60_000 }, () => {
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
    expect(summary.format).toBe('kizuna-sim-workload@2');
    expect(summary.learners).toHaveLength(3);
    for (const l of summary.learners) {
      expect(l.daysStudied).toBeLessThanOrEqual(30);
      expect(l.daysWithinGoal).toBeLessThanOrEqual(l.daysStudied);
      expect(l.catchUpDays).toBeLessThanOrEqual(l.daysStudied);
    }
    // W09-4 AC3: the three parts, from the learners and the due reviews of this summary.
    const { gate } = summary;
    expect(gate).toEqual(
      judgeGate({
        learners: summary.learners,
        recallShare: summary.recall.due.share,
        days: 30,
      }),
    );
    const passed = gate.time.passed && gate.recall.passed && gate.progress.passed;
    expect(verdict).toBe(passed ? 'pass' : 'fail');
    expect(summary.verdict).toBe(verdict);
    expect(summary.p50DailyMinutes).toBeGreaterThanOrEqual(0);
    expect(summary.p90DailyMinutes).toBeGreaterThanOrEqual(summary.p50DailyMinutes);
    // Q7a: rounded to 0.01 min.
    for (const p of [summary.p50DailyMinutes, summary.p90DailyMinutes])
      expect(Math.round(p * 100) / 100).toBe(p);
    // Q3: the fully adherent learner (option b) is reported alongside.
    expect(summary.adherent.daysStudied).toBe(30);
  });

  it('fails on progress alone: nobody meets a new kanji (W09-4 AC3)', () => {
    const { summary, verdict } = runWorkloadGate(
      createSeededRng(7),
      { ...small, newLimit: 0 },
      SMALL,
    );
    expect(summary.gate.time.passed).toBe(true);
    expect(summary.gate.progress).toMatchObject({ passed: false, medianKanji: 0 });
    expect(verdict).toBe('fail');
  });

  it('lists the brake it used and the hard stop in the config (W09-4)', () => {
    const configOf = (over: Partial<WorkloadConfig>) =>
      runWorkloadGate(createSeededRng(1), config({ learners: 1, days: 2, ...over }), SMALL).summary
        .config;
    expect(configOf({})).toMatchObject({
      newLimit: 5,
      brakeShare: BRAKE_SHARE,
      hardStop: false,
      reteachStrength: 0.5,
    });
    expect(configOf({ brakeShare: 0.6, hardStop: true })).toMatchObject({
      brakeShare: 0.6,
      hardStop: true,
    });
  });

  it('reports recall in the summary and its JSON, byte-identical per seed (W09-6 AC2, AC4, AC5)', () => {
    const a = runWorkloadGate(createSeededRng(42), small, SMALL);
    const b = runWorkloadGate(createSeededRng(42), small, SMALL);
    const { due, all, stuck } = a.summary.recall;
    expect(due.answered).toBeGreaterThan(0);
    expect(all.answered).toBeGreaterThanOrEqual(due.answered);
    expect(stuck.items).toBeGreaterThan(0);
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

describe('what the gate must fail (W04-3 AC6, W09-4 AC3)', { timeout: 180_000 }, () => {
  // All facets on and 30 new kanji a day failed here only because of stuck items, until W10-5: the
  // planner keeps even that within the time.
  it('one new kanji a day, by the progress', () => {
    const tooFew = config({ newLimit: 1, learners: 3, days: 180 });
    const { verdict, summary } = runWorkloadGate(createSeededRng(2026), tooFew, LARGE);
    expect(verdict).toBe('fail');
    expect(summary.gate.progress.passed).toBe(false);
  });

  it('answers that take far longer than planned, by their time', () => {
    // Over 60 s each, so they never count towards the learner's own speed.
    const sim = steady(3, { typed: { medianMs: 61_000, sigma: 0 } });
    const slow = config({ sim, learners: 3, days: 60 });
    const { gate, verdict } = runWorkloadGate(createSeededRng(7), slow, SMALL).summary;
    expect(gate.time.passed).toBe(false);
    expect(verdict).toBe('fail');
  });

  it('the old, too forgetful learners with a hard stop, by their recall', () => {
    const { sim } = DEFAULT_WORKLOAD_CONFIG;
    const scale = Math.log(1 / 0.9);
    const memory = {
      initialStability: 3 * scale,
      b: 0.01 / scale,
      c: 2,
      lapseFraction: 0.3,
      // Teaching again did nothing yet (W10-5).
      reteachStrength: 0,
    };
    const old = config({ sim: { ...sim, memory }, hardStop: true, learners: 10, days: 180 });
    const { verdict, summary } = runWorkloadGate(createSeededRng(2026), old, LARGE);
    // Their time may well be fine, so it is not checked here.
    expect(summary.gate.recall.passed).toBe(false);
    expect(summary.gate.recall.share).toBeLessThan(0.8);
    expect(verdict).toBe('fail');
  });
});

describe('look-alikes (W10-1 AC6)', () => {
  it('the second of a pair waits until the first is Young, as in the app', () => {
    const [first, second, third] = SMALL.kanji.map((k) => k.literal) as [string, string, string];
    const pair = (literal: string) => (literal === first ? [second] : [first]);
    const curriculum = {
      ...SMALL,
      kanji: SMALL.kanji.map((k, i) => (i < 2 ? { ...k, lookAlikes: pair(k.literal) } : k)),
    };
    const run = (over: typeof SMALL | typeof curriculum) =>
      simulateLearner(createSeededRng(5), config({ days: 20 }), over, { adherent: true });
    expect(run(SMALL).days[0]!.newKanji.slice(0, 2)).toEqual([first, second]);
    const { days } = run(curriculum);
    expect(days[0]!.newKanji.slice(0, 2)).toEqual([first, third]);
    const started = days.findIndex((d) => d.newKanji.includes(second));
    const right = days.findIndex((d) =>
      d.items.some((i) => i.traceId === `${first}:meaning` && i.mode === 'typed' && i.correct),
    );
    expect(right).toBeGreaterThanOrEqual(0);
    expect(started).toBeGreaterThan(right);
  });
});
