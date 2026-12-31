// W08-6: grading an answer, keeping progress and counting the summary. All pure.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ExerciseSpec } from '@kizuna/contracts';
import { grade, judge, type AnswerResponse } from '../src/index.js';
import { acceptedAnswers } from '../src/domain/answers.js';
import { addToProgress, type SavedAnswer } from '../src/domain/progress.js';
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

it('answers are accepted up to and including exactly 28 days', () => {
  const start = new Date('2026-01-01T00:00:00.000Z');
  const later = (ms: number) => new Date(start.getTime() + 28 * 86_400_000 + ms);
  expect([later(0), later(1)].map((now) => acceptsAnswers(start, now))).toEqual([true, false]);
});
