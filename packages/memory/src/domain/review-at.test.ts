import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { InvalidRetentionError } from './params.js';
import { reviewAt } from './review-at.js';
import type { Trace } from './learning.js';
import { recallAt } from './uncertainty.js';

const T0 = new Date('2026-12-31T09:00:00.000Z');
const DAY = 86_400_000;
const later = (ms: number) => new Date(T0.getTime() + ms);
const memory = (stability: number) => ({
  stability,
  difficulty: 5,
  lastReviewAt: T0,
  dueAt: later(3 * DAY),
  reps: 1,
  lapses: 0,
});
const graduated = (stability: number): Trace => ({
  state: 'graduated',
  step: 'typed',
  memory: memory(stability),
  dueAt: later(3 * DAY),
});

describe('reviewAt (W08-3 AC1)', () => {
  it('in Learning is the rule-based date, with or without a rating', () => {
    for (const m of [null, memory(0.2)]) {
      const trace: Trace = { state: 'learning', step: 'typed', memory: m, dueAt: later(DAY) };
      expect(reviewAt(trace, 'meaning', 0.9)).toEqual(later(DAY));
    }
  });

  it('at a target of 90% is S days after the last review, whatever the stored date', () => {
    expect(reviewAt(graduated(10), 'meaning', 0.9)).toEqual(later(10 * DAY));
    // A miss and then a right answer: the stored date is 3 days out, recall is gone much sooner.
    expect(reviewAt(graduated(0.25), 'meaning', 0.9)).toEqual(later(DAY / 4));
  });

  it('comes later for a lower target', () => {
    const at = (r: number) => reviewAt(graduated(10), 'meaning', r).getTime();
    expect(at(0.8)).toBeGreaterThan(at(0.9));
    expect(at(0.9)).toBeGreaterThan(at(0.95));
  });

  it('has passed exactly when recall is at or below the target', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 3650, noNaN: true }),
        fc.double({ min: 0.8, max: 0.95, noNaN: true }),
        fc.double({ min: 0, max: 3, noNaN: true }),
        (stability, retention, share) => {
          const due = reviewAt(graduated(stability), 'meaning', retention);
          const recall = (now: Date) => recallAt(memory(stability), 'meaning', now);
          const now = later(Math.round(share * stability * DAY));
          // Rounding in the recall formula, far below one part in a billion.
          const slack = 1e-12;
          if (due <= now) expect(recall(now)).toBeLessThanOrEqual(retention + slack);
          else expect(recall(now)).toBeGreaterThan(retention - slack);
          // The boundary itself: due then, not due a second before.
          expect(recall(due)).toBeLessThanOrEqual(retention + slack);
          expect(recall(new Date(due.getTime() - 1000))).toBeGreaterThan(retention);
        },
      ),
    );
  });

  it('refuses a target outside 80–95%', () => {
    expect(() => reviewAt(graduated(1), 'meaning', 0.99)).toThrow(InvalidRetentionError);
  });
});
