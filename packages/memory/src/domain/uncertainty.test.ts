import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FAMILY_PARAMS } from './params.js';
import {
  addEvidence,
  BASE_EVIDENCE,
  DEFAULT_PRIOR,
  EVIDENCE_FADE_DAYS,
  fadeEvidence,
  recallBelief,
  type BeliefTrace,
  type Evidence,
} from './uncertainty.js';

// W07-4 AC1 and AC2, spec memory.md#44-uncertainty:
//   n_eff ← n_eff · e^(−Δt/h) + w     h = 60 days; w = 1 typed, 0.5 multiple choice
//   R_now ~ Beta(R·κ, (1 − R)·κ)      κ = 2 + n_eff

const DAY = 86_400_000;
const T0 = new Date('2026-01-05T09:00:00.000Z');
const day = (n: number) => new Date(T0.getTime() + n * DAY);

type Answer = Parameters<typeof addEvidence>[1];
const typed = (n: number): Answer => ({ mode: 'typed', at: day(n) });
const mc = (n: number): Answer => ({ mode: 'mc', at: day(n) });

const NONE: Evidence = Object.freeze({ nEff: 0, nEffAt: null });
/** Adds the answers in the order given; every step is frozen, so a mutation throws. */
const collect = (answers: readonly Answer[], from: Evidence = NONE) =>
  answers.reduce<Evidence>((e, a) => Object.freeze(addEvidence(e, a)), from);

it('uses the constants of the spec', () => {
  expect([EVIDENCE_FADE_DAYS, BASE_EVIDENCE, DEFAULT_PRIOR]).toEqual([60, 2, 0.5]);
});

describe('addEvidence', () => {
  // e^(−1/2) = 0.6065306597, e^(−1) = 0.3678794412, e^(−3/2) = 0.2231301601.
  it.each([
    ['the first typed answer counts 1', [typed(0)], 1, 0],
    ['the first multiple-choice answer counts 0.5', [mc(0)], 0.5, 0],
    ['60 days fade 1 to 1/e', [typed(0), typed(60)], 1.3678794412, 60],
    ['typed, typed, multiple choice', [typed(0), typed(60), mc(90)], 1.3296608199, 90],
    ['two answers at the same moment add up', [typed(3), mc(3)], 1.5, 3],
    ['a late typed answer arrives already faded', [typed(60), typed(0)], 1.3678794412, 60],
    ['a late multiple-choice answer, too', [typed(60), mc(30)], 1.3032653299, 60],
  ] as const)('%s', (_name, answers, nEff, at) => {
    const e = collect(answers);
    expect(e.nEff).toBeCloseTo(nEff, 9);
    expect(e.nEffAt).toEqual(day(at));
  });

  it('property: the same sum in any order, never negative, always finite', () => {
    const answer = fc.record({
      mode: fc.constantFrom('mc' as const, 'typed' as const),
      at: fc
        .oneof(fc.integer({ min: 0, max: 3 * 365 * DAY }), fc.constantFrom(0, DAY, 60 * DAY))
        .map((ms) => new Date(T0.getTime() + ms)),
    });
    const deliveries = fc
      .array(answer, { minLength: 1, maxLength: 30 })
      .chain((answers) =>
        fc.tuple(
          fc.constant(answers),
          fc.shuffledSubarray(answers, { minLength: answers.length, maxLength: answers.length }),
        ),
      );
    fc.assert(
      fc.property(deliveries, ([answers, shuffled]) => {
        const latest = Math.max(...answers.map((a) => a.at.getTime()));
        const sum = answers.reduce(
          (total, a) =>
            total +
            (a.mode === 'typed' ? 1 : 0.5) * Math.exp(-(latest - a.at.getTime()) / DAY / 60),
          0,
        );
        for (const order of [answers, shuffled]) {
          const e = collect(order);
          expect(Number.isFinite(e.nEff)).toBe(true);
          expect(e.nEff).toBeGreaterThanOrEqual(0);
          expect(Math.abs(e.nEff - sum)).toBeLessThan(1e-9);
          expect(e.nEffAt?.getTime()).toBe(latest);
        }
      }),
    );
  });
});

describe('fadeEvidence', () => {
  it.each([
    ['no answer yet', NONE, 100, 0],
    ['at the last answer', { nEff: 2, nEffAt: day(0) }, 0, 2],
    ['30 days later', { nEff: 2, nEffAt: day(0) }, 30, 1.2130613194],
    ['60 days later', { nEff: 2, nEffAt: day(0) }, 60, 0.7357588823],
    ['before the last answer nothing fades', { nEff: 2, nEffAt: day(10) }, 0, 2],
  ] as const)('%s', (_name, evidence, now, expected) => {
    expect(fadeEvidence(evidence, day(now))).toBeCloseTo(expected, 9);
  });
});

describe('recallBelief', () => {
  /** S = 10 days, reviewed on day 0, one unit of evidence from then. */
  const reviewed: BeliefTrace = Object.freeze({
    facet: 'meaning',
    stability: 10,
    lastReviewAt: day(0),
    nEff: 1,
    nEffAt: day(0),
    priorP: 0.5,
  });
  /** No S yet: recall is the prior. */
  const unrated = (priorP: number | null, nEff = 0): BeliefTrace => ({
    ...reviewed,
    stability: null,
    lastReviewAt: null,
    nEff,
    nEffAt: nEff === 0 ? null : day(0),
    priorP,
  });

  it('after S days: R = 0.9 and κ = 2 + the evidence faded to now', () => {
    // n_eff = e^(−1/6) = 0.8464817249; sd = sqrt(0.09 / 3.8464817249).
    const b = recallBelief(reviewed, day(10));
    expect(b.recall).toBeCloseTo(0.9, 9);
    expect(b.alpha).toBeCloseTo(2.5618335524, 9);
    expect(b.beta).toBeCloseTo(0.2846481725, 9);
    expect(b.sd).toBeCloseTo(0.1529640656, 9);
  });

  it('R follows the FSRS formula with the decay w[20], not the prior', () => {
    const d = FAMILY_PARAMS.context.w[20]!;
    const f = 0.9 ** (-1 / d) - 1;
    const b = recallBelief({ ...reviewed, facet: 'context', priorP: 0.01 }, day(25));
    expect(b.recall).toBeCloseTo((1 + (f * 25) / 10) ** -d, 9);
  });

  // scipy 1.18.1, checked with mpmath: the same reference as beta.test.ts.
  it.each([
    [0.05, 5, 0.000158013, 0.1474640071, 0.077055175],
    [0.3, 1, 0.0368874596, 0.6442119672, 0.2291287847],
    [0.5, 0, 0.1, 0.9, 0.2886751346],
    [0.8, 20, 0.6870131582, 0.900574435, 0.0834057656],
    [0.95, 0, 0.8357304959, 1.0, 0.1258305739],
    [0.99, 60, 0.9741813541, 0.9996620213, 0.0125356634],
  ])('central 80%% interval and sd at R = %d, n_eff = %d', (r, nEff, low, high, sd) => {
    const b = recallBelief(unrated(r, nEff), day(0));
    expect(b.recall).toBe(r);
    expect(Math.abs(b.low - low)).toBeLessThan(1e-6);
    expect(Math.abs(b.high - high)).toBeLessThan(1e-6);
    expect(Math.abs(b.sd - sd)).toBeLessThan(1e-6);
  });

  it('the interval of a trace with S matches the reference for its R', () => {
    const b = recallBelief({ ...reviewed, nEff: 5, nEffAt: day(10) }, day(10));
    expect(Math.abs(b.low - 0.7517229745)).toBeLessThan(1e-6);
    expect(Math.abs(b.high - 0.994628044)).toBeLessThan(1e-6);
  });

  it('without S: the prior, or 0.5 when the row has none; its evidence fades as well', () => {
    expect(recallBelief(unrated(0.3), day(400))).toMatchObject({
      recall: 0.3,
      alpha: 0.6,
      beta: 1.4,
    });
    expect(recallBelief(unrated(null), day(0))).toMatchObject({ recall: 0.5, alpha: 1, beta: 1 });
    // κ = 2 + e^(−1)
    expect(recallBelief(unrated(0.5, 1), day(60)).alpha).toBeCloseTo(1.1839397206, 9);
  });

  it.each([
    ['at the last review', 0],
    ['before the last review', -5],
  ])('%s: R is 1 and the belief is one point', (_name, now) => {
    expect(recallBelief(reviewed, day(now))).toEqual({
      recall: 1,
      alpha: 3,
      beta: 0,
      low: 1,
      high: 1,
      sd: 0,
    });
  });

  it('a prior of 0 is one point too', () => {
    expect(recallBelief(unrated(0), day(0))).toEqual({
      recall: 0,
      alpha: 0,
      beta: 2,
      low: 0,
      high: 0,
      sd: 0,
    });
  });

  it('before the last answer but after the last review: R moves, the evidence does not fade', () => {
    const b = recallBelief({ ...reviewed, nEff: 2, nEffAt: day(20) }, day(10));
    expect(b.recall).toBeCloseTo(0.9, 9);
    expect(b.alpha + b.beta).toBeCloseTo(4, 9);
  });

  it('property: the sd falls strictly as n_eff grows, and the interval stays in [0, 1]', () => {
    const nEff = fc.double({ min: 0.01, max: 100, noNaN: true });
    fc.assert(
      fc.property(
        fc.double({ min: 0.001, max: 0.999, noNaN: true }),
        nEff,
        nEff,
        (r, less, extra) => {
          const few = recallBelief(unrated(r, less), day(0));
          const many = recallBelief(unrated(r, less + extra), day(0));
          expect(many.sd).toBeLessThan(few.sd);
          for (const b of [few, many]) {
            expect(b.low).toBeGreaterThanOrEqual(0);
            expect(b.high).toBeGreaterThanOrEqual(b.low);
            expect(b.high).toBeLessThanOrEqual(1);
          }
        },
      ),
    );
  });
});
