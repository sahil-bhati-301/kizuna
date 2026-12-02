import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Trace } from './learning.js';
import { traceStage } from './stage.js';

// W04-1 AC4, spec memory.md#46, WP Q3a (half-open intervals [1, 7), [7, 30), [30, 90), [90, ∞)).
// Expected API (stage.ts):
//   type Stage = 'new' | 'learning' | 'young' | 'mature' | 'strong' | 'mastered'
//   traceStage(trace: Trace | null): Stage     // null = no trace row / not yet seen in a lesson

const T = new Date('2026-01-05T09:00:00.000Z');

function trace(state: Trace['state'], stability: number | null): Trace {
  return {
    state,
    step: 'typed',
    dueAt: T,
    memory:
      stability === null
        ? null
        : { stability, difficulty: 5, lastReviewAt: T, dueAt: T, reps: 1, lapses: 0 },
  };
}

describe('traceStage', () => {
  it('no trace -> new', () => {
    expect(traceStage(null)).toBe('new');
  });

  it('learning without S -> learning', () => {
    expect(traceStage(trace('learning', null))).toBe('learning');
  });

  it('not yet graduated but with S (after a typed Again) -> learning, whatever S is', () => {
    expect(traceStage(trace('learning', 0.5))).toBe('learning');
    expect(traceStage(trace('learning', 40))).toBe('learning');
  });

  it.each([
    [0, 'learning'],
    [0.999, 'learning'],
    [1, 'young'],
    [6.999, 'young'],
    [7, 'mature'],
    [29.999, 'mature'],
    [30, 'strong'],
    [89.999, 'strong'],
    [90, 'mastered'],
    [36500, 'mastered'],
  ] as const)('graduated with S = %s d -> %s', (s, want) => {
    expect(traceStage(trace('graduated', s))).toBe(want);
  });

  it('graduated stage is monotonic in S (property)', () => {
    const order = ['learning', 'young', 'mature', 'strong', 'mastered'];
    const s = fc.double({ min: 0, max: 36500, noNaN: true });
    fc.assert(
      fc.property(s, s, (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        expect(order.indexOf(traceStage(trace('graduated', lo)))).toBeLessThanOrEqual(
          order.indexOf(traceStage(trace('graduated', hi))),
        );
      }),
    );
  });
});
