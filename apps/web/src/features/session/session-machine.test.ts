import type { AnswerResponse } from '@kizuna/drills/grading';
import { describe, expect, it } from 'vitest';
import { dueItem, newKanji, readingSpec, sessionWith, typedSpec } from './session-fixture';
import {
  exercisesLeft,
  initialState,
  sessionReducer,
  type SessionState,
  type Step,
} from './session-machine';

const load = (...args: Parameters<typeof sessionWith>) =>
  sessionReducer(initialState, { type: 'loaded', session: sessionWith(...args) });
let key = 0;
const answer = (state: SessionState, response: AnswerResponse) =>
  sessionReducer(state, { type: 'answered', answerKey: `k${++key}`, response });
const next = (state: SessionState) => sessionReducer(state, { type: 'continued' });
const text = (value: string): AnswerResponse => ({ kind: 'text', text: value });
const wrong = text('nonsense');

const nameOf = (step: Step) => (step.kind === 'lesson' ? 'card' : step.exercise.id);
const names = (state: SessionState) =>
  state.phase === 'loading' || state.phase === 'summary'
    ? [state.phase]
    : [nameOf(state.step), ...state.rest.map(nameOf)];
/** Answers the exercise on the screen right, or continues past a card. */
function right(state: SessionState): SessionState {
  if (state.phase !== 'answering') return next(state);
  const { key: answerKey } = state.step.exercise.spec;
  return next(
    answer(
      state,
      answerKey.kind === 'choice'
        ? { kind: 'choice', optionId: answerKey.correctOptionId }
        : text(answerKey.accept[0]!),
    ),
  );
}
const reviews = (n: number) => () =>
  ['一', '人', '年', '大', '十', '日', '海'].slice(0, n).map((k) => dueItem(typedSpec(k)));

describe('sessionReducer', () => {
  it('a new kanji: card, choice, typed, summary', () => {
    let state = load(() => [newKanji('日')]);
    expect([state.phase, names(state), exercisesLeft(state)]).toEqual([
      'lesson',
      ['card', 'x1', 'x2'],
      2,
    ]);
    state = next(state);
    expect(state).toMatchObject({ phase: 'answering', step: { exercise: { id: 'x1' } } });
    state = answer(state, { kind: 'choice', optionId: '日' });
    expect(state).toMatchObject({ phase: 'feedback', feedback: { correct: true, returns: false } });
    expect(exercisesLeft(state)).toBe(1);
    state = next(state);
    expect(state).toMatchObject({ phase: 'answering', step: { exercise: { id: 'x2' } } });
    state = right(state);
    expect(state).toEqual({ phase: 'summary' });
  });

  it('a missed typed exercise returns once, after five others', () => {
    let state = answer(load(reviews(7)), wrong);
    expect(state).toMatchObject({ phase: 'feedback', feedback: { correct: false, returns: true } });
    state = next(state);
    expect(names(state)).toEqual(['x2', 'x3', 'x4', 'x5', 'x6', 'x1', 'x7']);
    for (let i = 0; i < 5; i++) state = right(state);
    state = answer(state, { kind: 'dont_know' });
    expect(state).toMatchObject({ feedback: { correct: false, returns: false } });
    expect(names(next(state))).toEqual(['x7']);
  });

  it('near the end it returns last, and at once when it was the only one', () => {
    expect(names(next(answer(load(reviews(3)), wrong)))).toEqual(['x2', 'x3', 'x1']);
    const last = next(answer(load(reviews(1)), wrong));
    expect(last).toMatchObject({ phase: 'answering', step: { repeat: true } });
    expect(next(answer(last, wrong))).toEqual({ phase: 'summary' });
  });

  it('a missed choice returns until it is right, and its typed exercise waits for it', () => {
    let state = next(load(() => [newKanji('日'), newKanji('一'), ...reviews(5)()]));
    for (let miss = 0; miss < 3; miss++) {
      state = answer(state, { kind: 'choice', optionId: '本' });
      expect(state).toMatchObject({ feedback: { returns: true } });
      state = next(state);
      if (miss === 0) {
        // After x3, x4 and three reviews: never between a card and its choice.
        expect(names(state)).toEqual([
          'card',
          'x3',
          'x4',
          'x5',
          'x6',
          'x7',
          'x1',
          'x2',
          'x8',
          'x9',
        ]);
      }
      while (state.phase !== 'answering' || state.step.exercise.id !== 'x1') state = right(state);
    }
    state = right(state);
    expect(names(state)[0]).toBe('x2');
  });

  it('a forgiven typo and another valid reading are told apart', () => {
    const typo = answer(
      load(() => [dueItem(typedSpec('海', ['mountain']))]),
      text('mountian'),
    );
    expect(typo).toMatchObject({
      feedback: { correct: true, graded: { typoTolerated: true, matched: 'mountain' } },
    });
    const reading = answer(
      load(() => [dueItem(readingSpec)]),
      text('myounichi'),
    );
    expect(reading).toMatchObject({
      feedback: { correct: false, graded: { result: 'alt_valid' } },
    });
  });

  it("shows the server's verdict, only for the answer on the screen", () => {
    const state = answer(load(reviews(2)), wrong);
    if (state.phase !== 'feedback') throw new Error('no feedback');
    const { answerKey } = state.feedback;
    const confirm = (k: string, correct: boolean) =>
      sessionReducer(state, { type: 'confirmed', answerKey: k, correct });
    expect(confirm(answerKey, true)).toMatchObject({
      feedback: { correct: true, returns: false },
    });
    // The queue follows the verdict, both ways.
    expect(names(next(state))).toEqual(['x2', 'x1']);
    expect(names(next(confirm(answerKey, true)))).toEqual(['x2']);
    const taken = answer(load(reviews(2)), text('one'));
    if (taken.phase !== 'feedback') throw new Error('no feedback');
    const refused = sessionReducer(taken, {
      type: 'confirmed',
      answerKey: taken.feedback.answerKey,
      correct: false,
    });
    expect(names(next(taken))).toEqual(['x2']);
    expect(names(next(refused))).toEqual(['x2', 'x1']);
    expect(confirm(answerKey, false)).toBe(state);
    expect(confirm('other', true)).toBe(state);
  });

  it('ignores what does not fit the phase', () => {
    const answering = load(reviews(1));
    expect(next(answering)).toBe(answering);
    const feedback = answer(answering, wrong);
    expect(answer(feedback, wrong)).toBe(feedback);
    expect(answer({ phase: 'summary' }, wrong)).toEqual({ phase: 'summary' });
  });

  it('loaded again it leaves out what was answered, but not a choice still wrong, and its card', () => {
    const done = (correct: boolean) => ({ answers: 1, firstTryCorrect: correct, correct });
    const make = () => [newKanji('日'), newKanji('一'), dueItem(typedSpec('人'))];
    const state = load(make, { progress: { x1: done(true), x3: done(false), x5: done(false) } });
    expect(names(state)).toEqual(['x2', 'card', 'x3', 'x4']);
    expect(load(make, { status: 'completed' })).toEqual({ phase: 'summary' });
  });
});
