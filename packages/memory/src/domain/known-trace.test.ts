// W10-6 AC1 and AC5 (pure part): a trace for an item the learner says they know. Spec: memory.md §4.5.
import { describe, expect, it } from 'vitest';
import { startKnownTrace } from './known-trace.js';
import { isBeforeStart, startTrace, type LearningDay } from './learning.js';
import { FACET_FAMILIES } from './params.js';
import { replayTrace } from './replay.js';
import { reviewAt } from './review-at.js';
import { traceStage } from './stage.js';
import { recallBelief } from './uncertainty.js';

const DAY = 86_400_000;
const T0 = new Date('2026-12-10T09:00:00.000Z');
const after = (ms: number) => new Date(T0.getTime() + ms);
const learningDay: LearningDay = (from, n) =>
  new Date((Math.floor(from.getTime() / DAY) + n) * DAY);

describe('startKnownTrace', () => {
  it('is graduated with a stability of 14 days and due after 14 days at 90%', () => {
    for (const family of FACET_FAMILIES) {
      const trace = startKnownTrace(T0, { family, learningDay });
      expect(trace).toMatchObject({
        ...{ state: 'graduated', step: 'typed', dueAt: after(14 * DAY) },
        memory: { stability: 14, lastReviewAt: T0, reps: 0, lapses: 0 },
      });
      expect(traceStage(trace)).toBe('mature');
    }
  });

  it('a stricter target asks sooner, a looser one later, and reviewAt agrees', () => {
    const days = [0.95, 0.9, 0.8].map((retention) => {
      const { dueAt, ...trace } = startKnownTrace(T0, {
        family: 'meaning',
        retention,
        learningDay,
      });
      expect(reviewAt({ ...trace, dueAt }, 'meaning', retention, learningDay)).toEqual(dueAt);
      return (dueAt.getTime() - T0.getTime()) / DAY;
    });
    expect(days[0]).toBeLessThan(days[1]!);
    expect(days[1]).toBe(14);
    expect(days[2]).toBeGreaterThan(14);
  });

  it('is believed with a wide interval: nothing has been shown yet', () => {
    const { stability, lastReviewAt } = startKnownTrace(T0, {
      family: 'meaning',
      learningDay,
    }).memory!;
    const belief = (nEff: number) =>
      recallBelief(
        { facet: 'meaning', stability, lastReviewAt, nEff, nEffAt: null, priorP: 0.5 },
        after(14 * DAY),
      );
    expect(belief(0).recall).toBeCloseTo(0.9, 9);
    expect(belief(0).sd).toBeGreaterThan(belief(5).sd);
  });
});

describe('answers from before the start (AC5)', () => {
  const ctx = { family: 'meaning', learningDay } as const;
  const known = startKnownTrace(T0, ctx);

  it('only a trace that starts with a memory has a start; its own instant is not before it', () => {
    expect(isBeforeStart(known, after(-1))).toBe(true);
    expect(isBeforeStart(known, T0)).toBe(false);
    expect(isBeforeStart(startTrace(T0, { learningDay }), after(-DAY))).toBe(false);
  });

  it('a replay leaves them out', () => {
    const event = (id: string, occurredAt: Date) => ({
      ...{ id, occurredAt, receivedAt: after(DAY), grade: 'again' as const },
    });
    const late = [event('a', after(-1)), event('b', T0), event('c', after(-DAY))];
    const replayed = replayTrace({ trace: known }, late, ctx);
    expect(replayed.steps.map((s) => s.eventId)).toEqual(['b']);
    expect(replayTrace({ trace: known }, [late[0]!], ctx).trace).toEqual(known);
  });
});
