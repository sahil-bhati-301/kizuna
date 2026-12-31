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
/** Leaves the rule of W08-3 as it is: no answer is ever before itself. */
const noFloor = (from: Date) => from;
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
      expect(reviewAt(trace, 'meaning', 0.9, noFloor)).toEqual(later(DAY));
    }
  });

  it('at a target of 90% is S days after the last review, whatever the stored date', () => {
    expect(reviewAt(graduated(10), 'meaning', 0.9, noFloor)).toEqual(later(10 * DAY));
    // A miss and then a right answer: the stored date is 3 days out, recall is gone much sooner.
    expect(reviewAt(graduated(0.25), 'meaning', 0.9, noFloor)).toEqual(later(DAY / 4));
  });

  it('comes later for a lower target', () => {
    const at = (r: number) => reviewAt(graduated(10), 'meaning', r, noFloor).getTime();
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
          const due = reviewAt(graduated(stability), 'meaning', retention, noFloor);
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

  it('is never before the learning day after the last review (W09-1 Q2)', () => {
    const next = new Date('2027-01-01T04:00:00.000Z');
    const learningDay = (from: Date, n: number) => {
      expect([from, n]).toEqual([T0, 1]);
      return next;
    };
    const at = (trace: Trace) => reviewAt(trace, 'meaning', 0.9, learningDay);
    // Recall reaches 90% at 15:00 the same day, and at 21:00 the next day.
    expect(at(graduated(0.25))).toEqual(next);
    expect(at(graduated(1.5))).toEqual(later(1.5 * DAY));
    const learning = { state: 'learning', step: 'typed' } as const;
    expect(at({ ...learning, memory: memory(0.2), dueAt: later(3 * DAY) })).toEqual(later(3 * DAY));
    // Not typed yet: the stored date, whatever it is.
    expect(at({ ...learning, memory: null, dueAt: later(1) })).toEqual(later(1));
  });

  it('follows the learning days as they are now after a time-zone change', () => {
    /** Learning days that begin at these times, one after the other. */
    const daysFrom =
      (...starts: string[]) =>
      (from: Date, n: number) => {
        const all = starts.map((s) => new Date(s));
        return all[all.findLastIndex((s) => s <= from) + n]!;
      };
    // Missed at 09:00 in London (a day begins at 04:00), so stored as due at 04:00 on 1 January.
    const missed: Trace = {
      state: 'learning',
      step: 'typed',
      memory: memory(0.2),
      dueAt: new Date('2027-01-01T04:00:00.000Z'),
    };
    const newYork = daysFrom('2026-12-31T04:00:00Z', '2027-01-01T09:00:00Z');
    const tokyo = daysFrom('2026-12-31T04:00:00Z', '2026-12-31T19:00:00Z');
    const at = (trace: Trace, day: typeof tokyo) => reviewAt(trace, 'meaning', 0.9, day);
    expect(at(missed, newYork)).toEqual(new Date('2027-01-01T09:00:00Z'));
    expect(at(missed, tokyo)).toEqual(missed.dueAt);
    expect(at(graduated(0.25), newYork)).toEqual(new Date('2027-01-01T09:00:00Z'));
    expect(at(graduated(0.25), tokyo)).toEqual(new Date('2026-12-31T19:00:00Z'));
  });

  it('refuses a target outside 80–95%', () => {
    expect(() => reviewAt(graduated(1), 'meaning', 0.99, noFloor)).toThrow(InvalidRetentionError);
  });
});
