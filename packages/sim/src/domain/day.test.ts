import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { dayTime, type DayItem } from './day.js';

// W04-3 AC2 and Q2a (time accounting): daily review time is the sum of the simulated latencies
// of due Learning traces, graduated reviews and relearn steps; first lessons of new items are
// excluded from review time but reported in total study time.

const item = (kind: DayItem['kind'], latencyMs: number): Pick<DayItem, 'kind' | 'latencyMs'> => ({
  kind,
  latencyMs,
});

describe('dayTime (Q2a)', () => {
  it('counts learning, review and relearn latencies as review time, lessons only in total', () => {
    expect(
      dayTime([
        item('learning', 7000),
        item('review', 4000),
        item('relearn', 3000),
        item('lesson', 5000),
      ]),
    ).toEqual({ reviewMs: 14_000, totalMs: 19_000 });
  });

  it('counts the choice of an item taught again as review time (W10-5)', () => {
    expect(dayTime([item('reteach', 4000), item('review', 7000), item('lesson', 5000)])).toEqual({
      reviewMs: 11_000,
      totalMs: 16_000,
    });
  });

  it('is zero for a day without items', () => {
    expect(dayTime([])).toEqual({ reviewMs: 0, totalMs: 0 });
  });

  it('gives zero review time for a lessons-only day', () => {
    expect(dayTime([item('lesson', 6000), item('lesson', 2500)])).toEqual({
      reviewMs: 0,
      totalMs: 8500,
    });
  });

  it('review time is the sum of counted item latencies; total is the sum of all', () => {
    const itemArb = fc.record({
      kind: fc.constantFrom(
        'learning' as const,
        'review' as const,
        'relearn' as const,
        'lesson' as const,
        'reteach' as const,
      ),
      latencyMs: fc.integer({ min: 1, max: 120_000 }),
    });
    fc.assert(
      fc.property(fc.array(itemArb, { maxLength: 300 }), (items) => {
        const { reviewMs, totalMs } = dayTime(items);
        const counted = items.filter((i) => i.kind !== 'lesson');
        expect(reviewMs).toBe(counted.reduce((s, i) => s + i.latencyMs, 0));
        expect(totalMs).toBe(items.reduce((s, i) => s + i.latencyMs, 0));
        expect(reviewMs).toBeLessThanOrEqual(totalMs);
      }),
      { numRuns: 200 },
    );
  });
});
