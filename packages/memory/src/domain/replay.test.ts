// W07-3 AC2 and AC4 (pure part). Spec: memory.md §7.5 (concurrency and out-of-order answers), Q1a.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Grade } from './grade.js';
import {
  applyAnswer,
  startTrace,
  type LearningContext,
  type LearningDay,
  type Trace,
} from './learning.js';
import { FACET_FAMILIES, FAMILY_PARAMS } from './params.js';
import { replayTrace, type ReplayStep, type SchedulingEvent } from './replay.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const L = new Date('2026-01-05T09:00:00.000Z'); // lesson
const after = (ms: number) => new Date(L.getTime() + ms);
/** Fake rule: a learning day starts at 04:00 UTC. */
const learningDay: LearningDay = (from, n) => {
  const s = new Date(from.getTime() - 4 * HOUR);
  return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate() + n, 4));
};
const ctx: LearningContext = { family: 'meaning', retention: 0.9, learningDay };
const start = startTrace(L, { learningDay });

/** One typed answer; received an hour after it occurred unless said otherwise. */
const event = (
  id: string,
  occurredAt: Date,
  grade: Grade,
  receivedAt = new Date(occurredAt.getTime() + HOUR),
): SchedulingEvent => ({ id, occurredAt, receivedAt, grade });

/** The reference: apply the answers one by one, in the order given. */
const stepByStep = (base: Trace, events: readonly SchedulingEvent[], context = ctx) => {
  let trace = base;
  const steps = events.map((e): ReplayStep => {
    const before = trace;
    trace = applyAnswer(before, { mode: 'typed', grade: e.grade, at: e.occurredAt }, context).trace;
    return { eventId: e.id, before, after: trace };
  });
  return { trace, steps };
};
const idsOf = (r: { steps: readonly ReplayStep[] }) => r.steps.map((s) => s.eventId);

describe('replayTrace', () => {
  it('without events returns the base trace and no steps', () => {
    expect(replayTrace({ trace: start }, [], ctx)).toEqual({ trace: start, steps: [] });
  });

  it('property: in-order input equals step-by-step applyAnswer, and so does any shuffle', () => {
    const answer = fc.record({
      // Zero gaps give equal times, broken by received_at and then ID.
      gap: fc.oneof(
        fc.constant(0),
        fc.integer({ min: 1, max: 30 * MIN }),
        fc.integer({ min: 12 * HOUR, max: 40 * DAY }),
      ),
      receivedLater: fc.boolean(),
      grade: fc.constantFrom<Grade>('again', 'good'),
    });
    const history = fc.array(answer, { minLength: 1, maxLength: 12 }).chain((answers) => {
      let at = L.getTime();
      let received = L.getTime() + 1000 * DAY;
      const ordered = answers.map((a, i) => {
        at += a.gap;
        // received_at never falls, so (occurred_at, received_at, ID) is the order of this list.
        received += a.receivedLater ? 1 : 0;
        const id = `id-${String(i).padStart(2, '0')}`;
        return event(id, new Date(at), a.grade, new Date(received));
      });
      return fc.record({
        ordered: fc.constant(ordered),
        shuffled: fc.shuffledSubarray(ordered, { minLength: ordered.length }),
      });
    });
    fc.assert(
      fc.property(
        history,
        fc.constantFrom(...FACET_FAMILIES),
        fc.constantFrom(undefined, 0.8, 0.95),
        ({ ordered, shuffled }, family, retention) => {
          const context = { family, retention, learningDay };
          const expected = stepByStep(start, ordered, context);
          expect(replayTrace({ trace: start }, ordered, context)).toEqual(expected);
          expect(replayTrace({ trace: start }, shuffled, context)).toEqual(expected);
        },
      ),
    );
  });

  it('orders by occurred_at, then received_at, then ID', () => {
    const t = after(DAY);
    const [r1, r2] = [after(2 * DAY), after(3 * DAY)];
    // Each key disagrees with the ones after it.
    const events = [
      event('b', t, 'good', r2),
      event('c', t, 'again', r2),
      event('d', t, 'good', r1),
      event('a', after(DAY + 1), 'good', r1),
      event('e', after(DAY - 1), 'again', r2),
    ];
    const result = replayTrace({ trace: start }, events, ctx);
    expect(idsOf(result)).toEqual(['e', 'd', 'b', 'c', 'a']);
    const order = [4, 2, 0, 1, 3].map((i) => events[i]!);
    expect(result).toEqual(stepByStep(start, order));
  });

  it('the order of equal times decides the result', () => {
    const t = after(10 * MIN);
    const one = replayTrace({ trace: start }, [event('a', t, 'again'), event('b', t, 'good')], ctx);
    const two = replayTrace({ trace: start }, [event('a', t, 'good'), event('b', t, 'again')], ctx);
    expect(one.trace.memory!.stability).not.toBe(two.trace.memory!.stability);
  });

  it('changes neither its events nor its base', () => {
    const events = [event('b', after(2 * DAY), 'good'), event('a', after(DAY), 'again')];
    const base = { trace: structuredClone(start) };
    const before = structuredClone({ events, base });
    Object.freeze(events);
    Object.freeze(base.trace);
    replayTrace(base, events, ctx);
    expect({ events, base }).toEqual(before);
  });
});

describe('replayTrace from a checkpoint', () => {
  const asOf = after(10 * DAY);
  const checkpoint: Trace = {
    state: 'graduated',
    step: 'typed',
    memory: {
      stability: 10,
      difficulty: 5,
      lastReviewAt: after(8 * DAY),
      dueAt: after(18 * DAY),
      reps: 4,
      lapses: 1,
    },
    dueAt: after(18 * DAY),
    cameBack: false,
  };
  const older = event('older', new Date(asOf.getTime() - 1), 'again', after(30 * DAY));
  const exact = event('exact', asOf, 'good', after(10 * DAY));
  const newer = event('newer', new Date(asOf.getTime() + 3 * DAY), 'again');

  it('applies an event exactly at as_of and leaves out one 1 ms older, though received later', () => {
    const result = replayTrace({ trace: checkpoint, asOf }, [newer, older, exact], ctx);
    expect(idsOf(result)).toEqual(['exact', 'newer']);
    expect(result).toEqual(stepByStep(checkpoint, [exact, newer]));
    expect(result.trace.memory).toMatchObject({ reps: 6, lapses: 2 });
  });

  it('returns the checkpoint when every event is older', () => {
    expect(replayTrace({ trace: checkpoint, asOf }, [older], ctx)).toEqual({
      trace: checkpoint,
      steps: [],
    });
  });

  it('without as_of leaves nothing out', () => {
    const early = event('early', new Date(L.getTime() - HOUR), 'again');
    const result = replayTrace({ trace: start }, [exact, early], ctx);
    expect(idsOf(result)).toEqual(['early', 'exact']);
  });
});

describe('golden: a late wrong answer, checked by hand', () => {
  // FSRS-6 formulas, written out here from FAMILY_PARAMS without ts-fsrs. G is 3 for Good and 1 for
  // Again. All answers fall at the same time of day, so the days between them are whole.
  const w = FAMILY_PARAMS.meaning.w;
  const clamp = (d: number) => Math.min(10, Math.max(1, d));
  const d0 = (g: number) => w[4]! - Math.exp(w[5]! * (g - 1)) + 1;
  const recall = (t: number, s: number) => (1 + ((0.9 ** (-1 / w[20]!) - 1) * t) / s) ** -w[20]!;
  const nextD = (d: number, g: number) => {
    const damped = d - (w[6]! * (g - 3) * (10 - d)) / 9;
    return clamp(w[7]! * d0(4) + (1 - w[7]!) * damped);
  };
  const next = ([s, d]: readonly [number, number], g: number, t: number) => {
    const r = recall(t, s);
    const recalled =
      s * (1 + Math.exp(w[8]!) * (11 - d) * s ** -w[9]! * (Math.exp(w[10]! * (1 - r)) - 1));
    const forgotten = w[11]! * d ** -w[12]! * ((s + 1) ** w[13]! - 1) * Math.exp(w[14]! * (1 - r));
    return [g === 3 ? recalled : Math.min(s, forgotten), nextD(d, g)] as const;
  };

  it('replays Good (day 0), late Again (day 3), Good (day 5), Good (day 10)', () => {
    const first = [w[2]!, clamp(d0(3))] as const;
    const second = next(first, 1, 3);
    const third = next(second, 3, 2);
    const fourth = next(third, 3, 5);
    const byFormula = [first, second, third, fourth];
    // The same figures worked out once outside this code base, to 8 decimals.
    const byHand = [
      [2.3065, 2.11810397],
      [0.6368507, 7.39450274],
      [3.33802675, 7.38233661],
      [10.34500212, 7.37018264],
    ];

    const received = after(11 * DAY);
    const { trace, steps } = replayTrace(
      { trace: start },
      [
        event('good-0', after(0), 'good'),
        event('good-5', after(5 * DAY), 'good'),
        event('good-10', after(10 * DAY), 'good'),
        event('late-3', after(3 * DAY), 'again', received),
      ],
      ctx,
    );
    expect(idsOf({ steps })).toEqual(['good-0', 'late-3', 'good-5', 'good-10']);
    steps.forEach((step, i) => {
      for (const [s, d] of [byFormula[i]!, byHand[i]!]) {
        expect(step.after.memory!.stability).toBeCloseTo(s!, 6);
        expect(step.after.memory!.difficulty).toBeCloseTo(d!, 6);
      }
      expect(step.before).toEqual(i === 0 ? start : steps[i - 1]!.after);
    });
    expect(trace).toEqual(steps[3]!.after);
    expect(trace).toMatchObject({
      state: 'graduated',
      memory: { reps: 4, lapses: 1, lastReviewAt: after(10 * DAY) },
    });
  });
});
