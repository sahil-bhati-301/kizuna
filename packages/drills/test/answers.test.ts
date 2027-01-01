// W08-6, W10-2 AC3: grading an answer, keeping progress and counting the summary. All pure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ExerciseSpec } from '@kizuna/contracts';
import { grade, isPractice, judge, type AnswerResponse } from '../src/index.js';
import { acceptedAnswers } from '../src/domain/answers.js';
import type { PlannedItem } from '../src/domain/planner.js';
import { addToProgress, type SavedAnswer } from '../src/domain/progress.js';
import { skippedBy, withoutItems } from '../src/domain/skipped.js';
import { summarise } from '../src/domain/summary.js';
import { acceptsAnswers } from '../src/domain/windows.js';

const choice: ExerciseSpec = {
  version: 1,
  type: 'E1',
  input: 'choice',
  prompt: { text: '海' },
  options: [
    { id: '海', text: 'sea', relation: 'correct' },
    { id: '山', text: 'mountain', relation: 'random' },
  ],
  key: { kind: 'choice', correctOptionId: '海' },
};
const meaning: ExerciseSpec = {
  version: 1,
  type: 'E1',
  input: 'typed',
  prompt: { text: '海' },
  key: { kind: 'meaning', accept: ['sea', 'ocean'], rejects: ['tea'] },
};
const reading: ExerciseSpec = {
  version: 1,
  type: 'E4',
  input: 'typed',
  prompt: { text: '明日' },
  key: { kind: 'reading', accept: ['あした'], altValid: ['みょうにち'] },
};
const specs = [choice, meaning, reading];
const of = (spec: ExerciseSpec) => ({ id: 'x1', spec });

const anyResponse: fc.Arbitrary<AnswerResponse> = fc.oneof(
  fc
    .oneof(fc.string({ unit: 'binary' }), fc.constantFrom('sea', 'Ocean', 'ashita', 'みょうにち'))
    .map((text) => ({ kind: 'text' as const, text })),
  fc.constantFrom('海', '山', 'other').map((optionId) => ({ kind: 'choice' as const, optionId })),
  fc.constant({ kind: 'dont_know' as const }),
);

describe('judge', () => {
  it('says right exactly when the browser does', () => {
    fc.assert(
      fc.property(fc.constantFrom(...specs), anyResponse, (spec, response) => {
        const browser = grade(spec.key, response).result;
        const server = judge(of(spec), response);
        expect(server.result === 'correct').toBe(browser === 'correct');
        expect(server.errorClasses).toEqual(browser === 'alt_valid' ? ['R_ALT_VALID'] : []);
        expect(`${server.responseRaw}${server.responseNorm}`).not.toContain('\0');
      }),
      { numRuns: 500 },
    );
  });

  it('keeps no text for "I don\'t know"', () => {
    expect(judge(of(meaning), { kind: 'dont_know' })).toEqual({
      result: 'dont_know',
      errorClasses: [],
      responseRaw: null,
      responseNorm: null,
    });
  });
});

it('shows the accepted texts, for a choice the text of the right option', () => {
  expect(specs.map((spec) => acceptedAnswers(of(spec)))).toEqual([
    ['sea'],
    ['sea', 'ocean'],
    ['あした'],
  ]);
});

describe('isPractice (W09-5, W11-1 AC2)', () => {
  const items = { graduated: { graduated: true }, learning: { graduated: false }, old: {} };

  it('a first try counts, unless it repeats a question of a graduated item', () => {
    for (const item of Object.values(items)) {
      expect(isPractice(item, { attempt: 1 })).toBe(false);
      expect(isPractice(item, { attempt: 1, repeat: false })).toBe(false);
    }
    expect(isPractice(items.graduated, { attempt: 1, repeat: true })).toBe(true);
    expect(isPractice(items.learning, { attempt: 1, repeat: true })).toBe(false);
    expect(isPractice(items.old, { attempt: 1, repeat: true })).toBe(false);
  });

  it('a second try on the spot is practice, whatever the state of the item', () => {
    for (const item of Object.values(items))
      for (const attempt of [2, 3, 100])
        for (const repeat of [true, false, undefined])
          expect(isPractice(item, { attempt, repeat })).toBe(true);
  });
});

describe('addToProgress', () => {
  const saved = (second: number, correct: boolean, over: Partial<SavedAnswer> = {}) => ({
    exerciseId: 'x1',
    occurredAt: new Date(Date.UTC(2026, 0, 1, 0, 0, second)),
    correct,
    clean: correct,
    graduated: false,
    ...over,
  });

  it('takes the first try from the earliest answer, whatever order they arrive in', () => {
    const answers = [
      saved(1, false),
      saved(2, true, { graduated: true }),
      saved(3, true, { exerciseId: 'x2' }),
    ];
    const expected = {
      x1: {
        answers: 2,
        firstAt: '2026-01-01T00:00:01.000Z',
        firstTryCorrect: false,
        correct: true,
        graduated: true,
      },
      x2: {
        answers: 1,
        firstAt: '2026-01-01T00:00:03.000Z',
        firstTryCorrect: true,
        correct: true,
        graduated: false,
      },
    };
    expect(addToProgress({}, answers)).toEqual(expected);
    const oneByOne = answers.reduceRight((p, a) => addToProgress(p, [a]), {});
    expect(oneByOne).toEqual(expected);
  });

  it('a second try on the spot, right or wrong, leaves the question missed once (W11-1 AC2)', () => {
    for (const correct of [true, false]) {
      const both = [saved(1, false), saved(2, correct, { clean: false })];
      for (const order of [both, both.toReversed()]) {
        const progress = addToProgress({}, order);
        expect(Object.keys(progress)).toEqual(['x1']);
        expect(progress.x1).toMatchObject({ answers: 2, firstTryCorrect: false, correct });
      }
    }
  });

  it('of two answers at the same instant a miss is the first try', () => {
    const pair = [saved(1, true), saved(1, false)];
    for (const order of [pair, pair.toReversed()])
      expect(addToProgress({}, order).x1).toMatchObject({ firstTryCorrect: false, correct: true });
  });

  it('a right answer with help is right, but not on the first try', () => {
    expect(addToProgress({}, [saved(1, true, { clean: false })]).x1).toMatchObject({
      correct: true,
      firstTryCorrect: false,
    });
  });
});

describe('summarise: new kanji and new words apart (W10-2)', () => {
  let count = 0;
  /** An item with a choice and a typed exercise, x1 and x2, then x3 and x4, … */
  const item = (
    itemType: 'kanji' | 'word',
    itemId: string,
    facet: PlannedItem['facet'],
    reason: PlannedItem['reason'],
    hasWordCard = false,
  ): PlannedItem => ({
    ...{ itemType, itemId, facet, reason, traceId: null, graduated: false, lessonCard: null },
    ...(hasWordCard && {
      wordCard: { text: '海外', reading: 'かいがい', meanings: ['overseas'], kanji: [] },
    }),
    exercises: [choice, meaning].map((spec) => ({ id: `x${++count}`, spec })),
  });
  const started = (items: readonly PlannedItem[], ...answered: string[]) => {
    const progress = addToProgress(
      {},
      answered.map((exerciseId) => ({
        ...{ exerciseId, occurredAt: new Date(0), correct: false, clean: false, graduated: false },
      })),
    );
    const { kanjiStarted, wordsStarted } = summarise(
      { release: '1', items },
      progress,
      () => null,
      () => false,
    );
    return { kanjiStarted, wordsStarted };
  };

  it('a skipped kanji is not a started one, with or without an answer from another tab (W10-6)', () => {
    count = 0;
    const items = [
      ...[item('kanji', '海', 'meaning', 'NEW'), item('kanji', '山', 'meaning', 'NEW')],
      ...[item('kanji', '川', 'meaning', 'NEW'), item('kanji', '水', 'meaning', 'DUE')],
      item('word', '1', 'word_meaning', 'CONTEXT_UNLOCK', true),
    ];
    const progress = addToProgress(
      {},
      ['x1', 'x5'].map((exerciseId) => ({
        ...{ exerciseId, occurredAt: new Date(0), correct: true, clean: true, graduated: false },
      })),
    );
    const trace = (itemId: string, source: 'lesson' | 'self_report') => ({
      ...{ itemType: 'kanji' as const, itemId, facet: 'meaning' as const, source },
    });
    // 水 was skipped long ago and is an ordinary review here.
    const isSkipped = skippedBy([
      ...[trace('海', 'self_report'), trace('山', 'self_report')],
      ...[trace('川', 'lesson'), trace('水', 'self_report')],
    ]);
    const plan = { release: '1', items, order: ['x1', 'x3', 'x5', 'x7', 'x9', 'x2', 'x10'] };
    expect(summarise(plan, progress, () => null, isSkipped)).toMatchObject({
      kanjiStarted: 1,
      kanjiSkipped: 2,
      kanjiGraduated: 0,
      wordsStarted: 0,
    });
    const left = withoutItems(plan, isSkipped);
    expect(left.items.map((i) => i.itemId)).toEqual(['川', '水', '1']);
    expect(left.order).toEqual(['x5', 'x7', 'x9', 'x10']);
    expect(withoutItems({ release: '1', items }, isSkipped)).not.toHaveProperty('order');
  });

  it('counts a new word once, from the first answer to either of its items', () => {
    count = 0;
    const items = [
      item('word', '1', 'context', 'CONTEXT_UNLOCK'), // x1, x2
      item('word', '1', 'word_meaning', 'CONTEXT_UNLOCK', true), // x3, x4
      item('word', '2', 'context', 'CONTEXT_UNLOCK', true), // x5, x6
      item('word', '2', 'word_meaning', 'CONTEXT_UNLOCK'), // x7, x8
      item('kanji', '海', 'meaning', 'NEW'), // x9, x10
    ];
    expect(started(items)).toEqual({ kanjiStarted: 0, wordsStarted: 0 });
    for (const id of ['x1', 'x2', 'x3', 'x4', 'x5', 'x8'])
      expect(started(items, id), id).toEqual({ kanjiStarted: 0, wordsStarted: 1 });
    expect(started(items, 'x1', 'x3', 'x4')).toEqual({ kanjiStarted: 0, wordsStarted: 1 });
    expect(started(items, 'x2', 'x7')).toEqual({ kanjiStarted: 0, wordsStarted: 2 });
    expect(started(items, 'x9')).toEqual({ kanjiStarted: 1, wordsStarted: 0 });
    expect(started(items, 'x9', 'x10', 'x6')).toEqual({ kanjiStarted: 1, wordsStarted: 1 });
  });

  it('a word that has started before is not new, taught again or with an item to add', () => {
    count = 0;
    const items = [
      item('word', '1', 'context', 'RETEACH', true), // x1, x2
      item('word', '1', 'word_meaning', 'DUE'), // x3, x4
      item('word', '2', 'word_meaning', 'CONTEXT_UNLOCK'), // x5, x6
      item('word', '3', 'context', 'OVERDUE'), // x7, x8
      item('word', '4', 'context', 'RETEACH', true), // x9, x10
      item('word', '4', 'word_meaning', 'CONTEXT_UNLOCK'), // x11, x12
    ];
    const all = Array.from({ length: 12 }, (_, i) => `x${i + 1}`);
    expect(started(items, ...all)).toEqual({ kanjiStarted: 0, wordsStarted: 0 });
  });
});

it('answers are accepted up to and including exactly 28 days', () => {
  const start = new Date('2026-01-01T00:00:00.000Z');
  const later = (ms: number) => new Date(start.getTime() + 28 * 86_400_000 + ms);
  expect([later(0), later(1)].map((now) => acceptsAnswers(start, now))).toEqual([true, false]);
});
