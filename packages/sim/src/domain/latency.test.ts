import { createSeededRng } from '@kizuna/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { drawLatencyMs } from './latency.js';
import { DEFAULT_SIM_CONFIG, type SimConfig } from './population.js';

// W04-2 AC3, Q2a: latency is log-normal per answer and exercise type; median 7 s typed, 4 s MC,
// σ = 0.5 (σ of ln latency). Expected API (latency.ts):
//   drawLatencyMs(rng: Rng, mode: 'mc' | 'typed', latency: SimConfig['latency']): number   // > 0, ms
// Golden/sim: 10,000 seeded draws, median and spread within ±5% (relative).

const N = 10_000;

function draws(seed: number, mode: 'mc' | 'typed', latency: SimConfig['latency']) {
  const rng = createSeededRng(seed);
  return Array.from({ length: N }, () => drawLatencyMs(rng, mode, latency));
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return (s[N / 2 - 1]! + s[N / 2]!) / 2;
};

const sdOfLog = (xs: number[]) => {
  const logs = xs.map(Math.log);
  const mean = logs.reduce((a, b) => a + b, 0) / logs.length;
  return Math.sqrt(logs.reduce((a, b) => a + (b - mean) ** 2, 0) / (logs.length - 1));
};

const within5pct = (actual: number, expected: number) => {
  expect(actual).toBeGreaterThanOrEqual(expected * 0.95);
  expect(actual).toBeLessThanOrEqual(expected * 1.05);
};

describe('latency distribution over 10,000 seeded draws (AC3)', () => {
  it.each([
    ['typed', 7000],
    ['mc', 4000],
  ] as const)('%s: median %d ms ±5%, σ of ln 0.5 ±5%, all positive', (mode, expectedMedian) => {
    const xs = draws(4242, mode, DEFAULT_SIM_CONFIG.latency);
    expect(xs.every((x) => Number.isFinite(x) && x > 0)).toBe(true);
    within5pct(median(xs), expectedMedian);
    within5pct(sdOfLog(xs), 0.5);
  });

  it('log-normal shape: mean ≈ median · e^(σ²/2) (7000 · e^0.125 = 7932 ms) ±5%', () => {
    const xs = draws(77, 'typed', DEFAULT_SIM_CONFIG.latency);
    within5pct(xs.reduce((a, b) => a + b, 0) / N, 7932.0);
  });

  it.each([6000, 10_000])('follows the config: typed median swept to %d ms (W04-4)', (medianMs) => {
    const latency = { ...DEFAULT_SIM_CONFIG.latency, typed: { medianMs, sigma: 0.5 } };
    within5pct(median(draws(99, 'typed', latency)), medianMs);
  });
});

describe('determinism (AC5)', () => {
  it('property: same seed gives identical latencies', () => {
    fc.assert(
      fc.property(fc.nat({ max: 0xffff_ffff }), (seed) => {
        const run = () => {
          const rng = createSeededRng(seed);
          return Array.from({ length: 50 }, (_, i) =>
            drawLatencyMs(rng, i % 2 ? 'mc' : 'typed', DEFAULT_SIM_CONFIG.latency),
          );
        };
        expect(run()).toEqual(run());
      }),
      { numRuns: 25 },
    );
  });

  it('different seeds differ', () => {
    expect(draws(1, 'typed', DEFAULT_SIM_CONFIG.latency).slice(0, 20)).not.toEqual(
      draws(2, 'typed', DEFAULT_SIM_CONFIG.latency).slice(0, 20),
    );
  });
});
