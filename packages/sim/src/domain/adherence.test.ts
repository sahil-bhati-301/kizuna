import { createSeededRng } from '@kizuna/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { simulateAdherence, type AdherenceDay } from './adherence.js';
import { DEFAULT_SIM_CONFIG } from './population.js';

// W04-2 AC4, Q2a: studies on 85% of days (all days, long breaks included); breaks geometric with
// mean 1.5 days; one 7-day break per 90 days. Expected API (adherence.ts):
//   type AdherenceDay = 'study' | 'break' | 'long_break'
//   simulateAdherence(rng: Rng, days: number, adherence: SimConfig['adherence']): readonly AdherenceDay[]
// "Mean break length" is measured over runs of 'break' days only (the geometric breaks); 'long_break'
// days are the 7-day breaks. Q4 (owner): 85% is the overall rate, long breaks included.
// Golden/sim: 10,000 seeded days (AC4's floor) for the rates; the mean short-break length uses
// 100,000 days so a correct implementation cannot fail on the fixed seed. Each within ±5% (relative).

const N = 10_000;

/** Lengths of maximal runs of `kind`. */
function runs(days: readonly AdherenceDay[], kind: AdherenceDay): number[] {
  const out: number[] = [];
  let len = 0;
  for (const d of days) {
    if (d === kind) len++;
    else if (len > 0) {
      out.push(len);
      len = 0;
    }
  }
  if (len > 0) out.push(len);
  return out;
}

const within5pct = (actual: number, expected: number) => {
  expect(actual).toBeGreaterThanOrEqual(expected * 0.95);
  expect(actual).toBeLessThanOrEqual(expected * 1.05);
};

describe('adherence over 10,000 seeded days (AC4)', () => {
  const days = simulateAdherence(createSeededRng(2026), N, DEFAULT_SIM_CONFIG.adherence);

  it('returns one entry per day, each a known kind', () => {
    expect(days).toHaveLength(N);
    for (const d of days) expect(['study', 'break', 'long_break']).toContain(d);
  });

  it('study rate ≈ 0.85 ±5%', () => {
    within5pct(days.filter((d) => d === 'study').length / N, 0.85);
  });

  it('mean (geometric) break length ≈ 1.5 days ±5% (100,000 days)', () => {
    const long = simulateAdherence(createSeededRng(2026), 100_000, DEFAULT_SIM_CONFIG.adherence);
    expect(long).toHaveLength(100_000);
    const lengths = runs(long, 'break');
    expect(lengths.length).toBeGreaterThan(1000);
    within5pct(lengths.reduce((a, b) => a + b, 0) / lengths.length, 1.5);
  });

  it('has multi-day breaks', () => {
    expect(Math.max(...runs(days, 'break'))).toBeGreaterThanOrEqual(2);
  });

  it('long breaks: 7 days each, one per 90 days (10,000 / 90 = 111.1) ±5%', () => {
    const lengths = runs(days, 'long_break');
    for (const len of lengths) expect(len % 7).toBe(0);
    const longBreaks = lengths.reduce((a, b) => a + b, 0) / 7;
    within5pct(longBreaks, N / 90);
  });
});

describe('follows the config', () => {
  // 40,000 days: at mean 3 the break-length estimate needs more breaks to sit well inside ±5%.
  it('studyRate 0.6 and meanBreakDays 3 are honoured ±5% (40,000 days)', () => {
    const n = 40_000;
    const days = simulateAdherence(createSeededRng(31), n, {
      ...DEFAULT_SIM_CONFIG.adherence,
      studyRate: 0.6,
      meanBreakDays: 3,
    });
    within5pct(days.filter((d) => d === 'study').length / n, 0.6);
    const lengths = runs(days, 'break');
    within5pct(lengths.reduce((a, b) => a + b, 0) / lengths.length, 3);
  });
});

describe('determinism (AC5)', () => {
  it('property: same seed gives identical study days', () => {
    fc.assert(
      fc.property(fc.nat({ max: 0xffff_ffff }), (seed) => {
        const a = simulateAdherence(createSeededRng(seed), 180, DEFAULT_SIM_CONFIG.adherence);
        const b = simulateAdherence(createSeededRng(seed), 180, DEFAULT_SIM_CONFIG.adherence);
        expect(a).toEqual(b);
      }),
      { numRuns: 25 },
    );
  });

  it('different seeds differ', () => {
    const a = simulateAdherence(createSeededRng(1), 180, DEFAULT_SIM_CONFIG.adherence);
    const b = simulateAdherence(createSeededRng(2), 180, DEFAULT_SIM_CONFIG.adherence);
    expect(a).not.toEqual(b);
  });
});
