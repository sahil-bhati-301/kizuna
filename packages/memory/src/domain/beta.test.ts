import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { betaQuantile } from './beta.js';

// W07-4 AC2, spec memory.md#44-uncertainty: R_now ~ Beta(R·κ, (1 − R)·κ), κ = 2 + n_eff.

const TOL = 1e-6;

/** Columns: R, n_eff, 10% quantile, 90% quantile, sd. From scipy 1.18.1, checked with mpmath. */
const REFERENCE: readonly (readonly [number, number, number, number, number])[] = [
  [0.05, 0, 0.0, 0.1642695041, 0.1258305739],
  [0.05, 0.5, 3.2e-9, 0.166585909, 0.1164964745],
  [0.05, 1, 5.56e-8, 0.1661657333, 0.1089724736],
  [0.05, 5, 0.000158013, 0.1474640071, 0.077055175],
  [0.05, 20, 0.006520773, 0.1113871065, 0.045444663],
  [0.05, 60, 0.0192264813, 0.0870837708, 0.0274584824],
  [0.3, 0, 0.0146844756, 0.7159887223, 0.2645751311],
  [0.3, 0.5, 0.025637362, 0.6752503416, 0.2449489743],
  [0.3, 1, 0.0368874596, 0.6442119672, 0.2291287847],
  [0.3, 5, 0.1021982918, 0.5272244819, 0.1620185175],
  [0.3, 20, 0.1805467509, 0.4277467366, 0.0955533086],
  [0.3, 60, 0.2271619593, 0.3756646272, 0.0577350269],
  [0.5, 0, 0.1, 0.9, 0.2886751346],
  [0.5, 0.5, 0.1309001007, 0.8690998993, 0.2672612419],
  [0.5, 1, 0.1564755869, 0.8435244131, 0.25],
  [0.5, 5, 0.2642056706, 0.7357943294, 0.1767766953],
  [0.5, 20, 0.3644316019, 0.6355683981, 0.104257207],
  [0.5, 60, 0.4188357947, 0.5811642053, 0.0629940788],
  [0.8, 0, 0.4316076993, 0.9982290075, 0.2309401077],
  [0.8, 0.5, 0.4681225665, 0.9955423181, 0.2138089935],
  [0.8, 1, 0.4956239753, 0.9918682941, 0.2],
  [0.8, 5, 0.5987560873, 0.9578016841, 0.1414213562],
  [0.8, 20, 0.6870131582, 0.900574435, 0.0834057656],
  [0.8, 60, 0.7333027242, 0.8624598913, 0.0503952631],
  [0.9, 0, 0.6570110123, 0.9999954264, 0.1732050808],
  [0.9, 0.5, 0.6746868871, 0.9999643812, 0.1603567451],
  [0.9, 1, 0.6891190782, 0.9998631707, 0.15],
  [0.9, 5, 0.7517229745, 0.994628044, 0.1060660172],
  [0.9, 20, 0.8143957475, 0.969204988, 0.0625543242],
  [0.9, 60, 0.8493177909, 0.94504411, 0.0377964473],
  [0.95, 0, 0.8357304959, 1.0, 0.1258305739],
  [0.95, 0.5, 0.833414091, 0.9999999968, 0.1164964745],
  [0.95, 1, 0.8338342667, 0.9999999444, 0.1089724736],
  [0.95, 5, 0.8525359929, 0.999841987, 0.077055175],
  [0.95, 20, 0.8886128935, 0.993479227, 0.045444663],
  [0.95, 60, 0.9129162292, 0.9807735187, 0.0274584824],
  [0.99, 0, 0.9980567453, 1.0, 0.0574456265],
  [0.99, 0.5, 0.9957558706, 1.0, 0.0531843156],
  [0.99, 1, 0.9930462177, 1.0, 0.0497493719],
  [0.99, 5, 0.9769332006, 1.0, 0.0351781182],
  [0.99, 20, 0.9694098282, 0.9999991192, 0.0207469222],
  [0.99, 60, 0.9741813541, 0.9996620213, 0.0125356634],
  [0.999, 0, 1.0, 1.0, 0.0182482876],
  [0.999, 0.5, 1.0, 1.0, 0.0168946314],
  [0.999, 1, 1.0, 1.0, 0.0158034806],
  [0.999, 5, 0.9999999748, 1.0, 0.0111747483],
  [0.999, 20, 0.9997777039, 1.0, 0.006590507],
  [0.999, 60, 0.9980427997, 1.0, 0.0039821028],
];

const shape = fc.oneof(
  fc.double({ min: 1e-4, max: 500, noNaN: true }),
  // Evenly over the orders of magnitude, so that small shapes are drawn often.
  fc.double({ min: -4, max: Math.log10(500), noNaN: true }).map((e) => 10 ** e),
);
const probability = fc.double({ min: 0.001, max: 0.999, noNaN: true });

/** Every failure message names the arguments. */
const closeTo = (actual: number, expected: number, args: readonly number[]) =>
  expect(Math.abs(actual - expected), `${args.join(', ')}: ${actual} vs ${expected}`).toBeLessThan(
    TOL,
  );

describe('betaQuantile', () => {
  it('matches the reference table at 10% and 90%', () => {
    for (const [r, nEff, low, high] of REFERENCE) {
      const a = r * (2 + nEff);
      const b = (1 - r) * (2 + nEff);
      closeTo(betaQuantile(0.1, a, b), low, [0.1, r, nEff]);
      closeTo(betaQuantile(0.9, a, b), high, [0.9, r, nEff]);
    }
  });

  // The CDF of Beta(2, 2) is 3x² − 2x³: 0.15625 at x = 1/4. By symmetry 1/2 is the median.
  it('inverts CDFs worked out by hand', () => {
    closeTo(betaQuantile(0.3, 1, 1), 0.3, [0.3, 1, 1]);
    closeTo(betaQuantile(0.15625, 2, 2), 0.25, [0.15625, 2, 2]);
    closeTo(betaQuantile(0.84375, 2, 2), 0.75, [0.84375, 2, 2]);
    closeTo(betaQuantile(0.5, 40, 40), 0.5, [0.5, 40, 40]);
  });

  it('property: equals the closed forms p^(1/a) for b = 1 and 1 − (1 − p)^(1/b) for a = 1', () => {
    fc.assert(
      fc.property(probability, shape, (p, s) => {
        closeTo(betaQuantile(p, s, 1), p ** (1 / s), [p, s, 1]);
        closeTo(betaQuantile(p, 1, s), 1 - (1 - p) ** (1 / s), [p, 1, s]);
      }),
    );
  });

  it('property: in [0, 1], never NaN, rising with p, and symmetric', () => {
    fc.assert(
      fc.property(probability, probability, shape, shape, (p1, p2, a, b) => {
        const [p, larger] = p1 <= p2 ? [p1, p2] : [p2, p1];
        const q = betaQuantile(p, a, b);
        // NaN fails both comparisons.
        expect(q).toBeGreaterThanOrEqual(0);
        expect(q).toBeLessThanOrEqual(1);
        expect(betaQuantile(larger, a, b)).toBeGreaterThanOrEqual(q - TOL);
        closeTo(q, 1 - betaQuantile(1 - p, b, a), [p, a, b]);
      }),
    );
  });
});
