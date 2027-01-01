import type { AnswerResponse } from '@kizuna/drills/grading';
import { describe, expect, it } from 'vitest';
import {
  againKanji,
  againWord,
  dueItem,
  newKanji,
  newWord,
  readingSpec,
  sessionWith,
  typedSpec,
} from './session-fixture';
import {
  exercisesLeft,
  initialState,
  reasonOf,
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

describe('"I already know this" (W10-6)', () => {
  const skip = (state: SessionState) => {
    if (state.phase !== 'lesson') throw new Error('no card on the screen');
    return sessionReducer(state, { type: 'skipped', item: state.step.item });
  };

  it('takes the card and both questions of the kanji away, and the rest goes on', () => {
    const state = load(() => [newKanji('日'), newKanji('一')], { order: ['x1', 'x3', 'x2', 'x4'] });
    expect(names(state)).toEqual(['card', 'x1', 'card', 'x3', 'x2', 'x4']);
    expect(exercisesLeft(state)).toBe(4);
    const left = skip(state);
    expect(names(left)).toEqual(['card', 'x3', 'x4']);
    expect(exercisesLeft(left)).toBe(2);
    expect(names(skip(left))).toEqual(['summary']);
  });

  it('comes too late once the learner has gone on', () => {
    const state = load(() => [newKanji('日'), newKanji('一')]);
    if (state.phase !== 'lesson') throw new Error('no card on the screen');
    const { item } = state.step;
    const answering = next(state);
    expect(sessionReducer(answering, { type: 'skipped', item })).toBe(answering);
  });
});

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

  it('a forgiven typo counts as right, and the spelling is known', () => {
    const typo = answer(
      load(() => [dueItem(typedSpec('海', ['mountain']))]),
      text('mountian'),
    );
    expect(typo).toMatchObject({
      feedback: { correct: true, graded: { typoTolerated: true, matched: 'mountain' } },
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

describe('sessionReducer with an order (W09-2)', () => {
  const wrongChoice: AnswerResponse = { kind: 'choice', optionId: '本' };
  const cardOf = (step: Step) =>
    step.kind === 'lesson' ? `card ${step.item.itemId}` : nameOf(step);
  const steps = (state: SessionState) =>
    state.phase === 'loading' || state.phase === 'summary'
      ? []
      : [cardOf(state.step), ...state.rest.map(cardOf)];
  const done = (correct: boolean) => ({ answers: 1, firstTryCorrect: correct, correct });
  const mixed = () => [newKanji('日'), newKanji('一'), dueItem(typedSpec('人'))];
  const order = ['x5', 'x1', 'x3', 'x2', 'x4'];
  /** Exercise x1 with its typed x2, then `n` reviews from x3 on. */
  const oneNew = (n: number) => () => [
    newKanji('日'),
    ...Array.from({ length: n }, () => dueItem(typedSpec('海'))),
  ];

  it('follows it, with each card right before the first exercise of its item', () => {
    const state = load(mixed, { order });
    expect(steps(state)).toEqual(['x5', 'card 日', 'x1', 'card 一', 'x3', 'x2', 'x4']);
    expect(exercisesLeft(state)).toBe(5);
  });

  it('without one, shows item by item', () => {
    expect(steps(load(mixed))).toEqual(['card 日', 'x1', 'x2', 'card 一', 'x3', 'x4', 'x5']);
  });

  it('loaded again it goes on in the same order, with cards only for untouched items', () => {
    const some = load(mixed, { order, progress: { x5: done(true), x1: done(true) } });
    expect(steps(some)).toEqual(['card 一', 'x3', 'x2', 'x4']);
    const missed = load(mixed, {
      order,
      progress: { x5: done(false), x1: done(true), x3: done(false) },
    });
    expect(steps(missed)).toEqual(['x3', 'x2', 'x4']);
    expect(missed).toMatchObject({ step: { repeat: true } });
    expect(load(mixed, { order: [], items: [], status: 'expired' })).toEqual({ phase: 'summary' });
  });

  it('a miss returns after five others', () => {
    const turned = ['x7', 'x6', 'x5', 'x4', 'x3', 'x2', 'x1'];
    const state = next(answer(load(reviews(7), { order: turned }), wrong));
    expect(names(state)).toEqual(['x6', 'x5', 'x4', 'x3', 'x2', 'x7', 'x1']);
  });

  it('the typed exercise of a missed choice keeps its distance to it', () => {
    const planned = ['x1', 'x3', 'x4', 'x5', 'x6', 'x7', 'x2', 'x8', 'x9', 'x10', 'x11', 'x12'];
    let state = next(load(oneNew(12), { order: [...planned, 'x13', 'x14'] }));
    state = answer(state, wrongChoice);
    // Five others, the choice, five others, the typed one.
    const after = ['x3', 'x4', 'x5', 'x6', 'x7', 'x1', 'x8', 'x9', 'x10', 'x11', 'x12', 'x2'];
    expect(names(next(state))).toEqual([...after, 'x13', 'x14']);
    // The same when only the server calls it wrong.
    const taken = answer(next(load(oneNew(12), { order: [...planned, 'x13', 'x14'] })), {
      kind: 'choice',
      optionId: '日',
    });
    if (taken.phase !== 'feedback') throw new Error('no feedback');
    const { answerKey } = taken.feedback;
    const refused = sessionReducer(taken, { type: 'confirmed', answerKey, correct: false });
    expect(names(next(refused))).toEqual([...after, 'x13', 'x14']);
  });

  it('missed again, the choice takes its typed exercise along again', () => {
    const order = ['x1', 'x3', 'x4', 'x5', 'x6', 'x7', 'x2', 'x8'];
    let state = next(answer(next(load(oneNew(6), { order })), wrongChoice));
    expect(names(state)).toEqual(['x3', 'x4', 'x5', 'x6', 'x7', 'x1', 'x8', 'x2']);
    for (let i = 0; i < 5; i++) state = right(state);
    expect(names(next(answer(state, wrongChoice)))).toEqual(['x8', 'x1', 'x2']);
  });

  it('near the end the typed exercise goes last, and never forward', () => {
    // A first day: five choices, then five typed, four others apart.
    const five = () => ['日', '一', '人', '年', '大'].map(newKanji);
    const day = ['x1', 'x3', 'x5', 'x7', 'x9', 'x2', 'x4', 'x6', 'x8', 'x10'];
    const state = next(answer(next(load(five, { order: day })), wrongChoice));
    expect(steps(state)).toEqual([
      ...['card 一', 'x3', 'card 人', 'x5', 'card 年', 'x7', 'card 大', 'x9'],
      ...['x4', 'x1', 'x6', 'x8', 'x10', 'x2'],
    ]);
    const short = next(
      answer(next(load(oneNew(2), { order: ['x1', 'x3', 'x4', 'x2'] })), wrongChoice),
    );
    expect(names(short)).toEqual(['x3', 'x4', 'x1', 'x2']);
  });

  it('says why a step is there: a repeat is relearning, else the reason of its item', () => {
    const unlocked = { ...dueItem(readingSpec), reason: 'CONTEXT_UNLOCK' as const };
    const reasonNow = (state: SessionState) => {
      if (state.phase === 'loading' || state.phase === 'summary') throw new Error('no step');
      return reasonOf(state.step);
    };
    const card = load(() => [newKanji('日')]);
    expect(reasonNow(card)).toBe('NEW');
    expect(reasonNow(next(card))).toBe('NEW');
    expect(reasonNow(load(() => [unlocked]))).toBe('CONTEXT_UNLOCK');
    const due = load(reviews(1));
    expect(reasonNow(due)).toBe('DUE');
    expect(reasonNow(next(answer(due, wrong)))).toBe('RELEARN');
  });
});

/**
 * The lists of W10-2 AC4. o: another question; R: a related one; M: the missed one; T: the typed
 * question of a missed choice. Left: what waits. Right: the same with M (and T) back in it.
 */
const RETURNS: readonly (readonly [why: string, waiting: string, after: string])[] = [
  ['nothing related near: behind five others', 'oRoooooo', 'oRoooMooo'],
  ['one before it: the next later place', 'ooooRoo', 'ooooRoMo'],
  ['one behind it: past that one', 'oooooRooo', 'oooooRoMoo'],
  ['a later place, also when an earlier one is nearer', 'ooooRRRRoo', 'ooooRRRRoMo'],
  ['later may mean last', 'ooooRo', 'ooooRoM'],
  ['none later: the nearest earlier one', 'ooooR', 'oooMoR'],
  ['the same near the end', 'ooR', 'oMoR'],
  ['never the very next question', 'oR', 'oRM'],
  ['nowhere: the usual place', 'RoRoRoR', 'RoRoRMoR'],
  ['only related ones', 'RRR', 'RRRM'],
  ['nothing waits', '', 'M'],
  ['the typed one keeps its distance', 'oooooToooooooo', 'oooooMoooooTooo'],
  ['right behind the choice it stays there', 'TooooRoo', 'ooooRoMTo'],
  ['the typed one looks for a place of its own', 'oToooooRooo', 'oooooMoRoToo'],
  ['none later: an earlier one behind the choice', 'ooToooooR', 'oooooMoToR'],
  ['but not next to it, and never before it', 'oToooooR', 'oooooMoTR'],
  ['both move', 'oToooRooRoo', 'ooooRoMoRoTo'],
  ['the choice moves forward, the typed one stays last', 'oooTR', 'ooMoRT'],
];

describe('a missed question does not come back next to a related one (W10-2 AC4)', () => {
  const wrongChoice: AnswerResponse = { kind: 'choice', optionId: '本' };
  /** 明日 is written with 日. */
  const tomorrow = () => dueItem(readingSpec);
  const wordItem = (itemId: string, prompt: string) => ({
    ...dueItem({ ...readingSpec, prompt: { text: prompt } } as typeof readingSpec),
    itemId,
  });
  /** Misses the question of the first item, and shows the rest as in the lists. */
  const missFirst = (
    list: string,
    make: { missed: () => ReturnType<typeof dueItem>; related: () => ReturnType<typeof dueItem> },
  ) => {
    const hasChoice = list.includes('T');
    const letters = new Map<string, string>([
      ['x1', 'M'],
      ...(hasChoice ? [['x2', 'T'] as const] : []),
    ]);
    const order = ['x1'];
    const others = [...list].flatMap((letter) => {
      if (letter === 'T') {
        order.push('x2');
        return [];
      }
      const id = `x${letters.size + 1}`;
      letters.set(id, letter);
      order.push(id);
      return [letter];
    });
    let state = load(
      () => [
        make.missed(),
        ...others.map((letter) => (letter === 'R' ? make.related() : dueItem(typedSpec('一')))),
      ],
      { order },
    );
    if (state.phase === 'lesson') state = next(state);
    state = answer(state, hasChoice ? wrongChoice : wrong);
    expect(state).toMatchObject({ phase: 'feedback', feedback: { returns: true } });
    const shown = next(state);
    if (shown.phase !== 'answering') throw new Error('no question');
    return [shown.step, ...shown.rest].map((step) => letters.get(nameOf(step))).join('');
  };

  it.each(RETURNS)('%s: %s', (_, waiting, after) => {
    const missed = waiting.includes('T') ? () => newKanji('日') : () => dueItem(typedSpec('日'));
    expect(missFirst(waiting, { missed, related: tomorrow })).toBe(after);
  });

  it('related: the same kanji or word, or a word and a kanji in it; not two words', () => {
    const kanji = () => dueItem(typedSpec('日'));
    const isRelated = (missed: typeof kanji, related: typeof kanji) => {
      const shown = missFirst('ooooRoo', { missed, related });
      expect(['ooooRMoo', 'ooooRoMo']).toContain(shown);
      return shown === 'ooooRoMo';
    };
    expect(isRelated(kanji, kanji)).toBe(true);
    expect(isRelated(kanji, tomorrow)).toBe(true);
    expect(isRelated(tomorrow, kanji)).toBe(true);
    // The other question about the same word.
    expect(isRelated(tomorrow, () => ({ ...tomorrow(), facet: 'word_meaning' }))).toBe(true);
    expect(isRelated(tomorrow, () => wordItem('5', '日本'))).toBe(false);
    expect(isRelated(kanji, () => wordItem('5', '大人'))).toBe(false);
    expect(isRelated(kanji, () => dueItem(typedSpec('大')))).toBe(false);
  });

  it('a card belongs to the question after it, and is no question itself', () => {
    // x1 生; x2 to x6 others; x7 reading, x8 and x9 meaning of the new word 生物; x10 to x12 others.
    const make = () => [
      dueItem(typedSpec('生', ['life'])),
      ...reviews(5)(),
      ...newWord('context'),
      ...reviews(3)(),
    ];
    const order = ['x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x10', 'x11', 'x8', 'x12', 'x9'];
    const state = next(answer(load(make, { order }), wrong));
    expect(names(state)).toEqual([
      ...['x2', 'x3', 'x4', 'x5', 'x6', 'card', 'x7', 'x10', 'x1', 'x11', 'x8', 'x12', 'x9'],
    ]);
  });

  it("follows the server's verdict too", () => {
    const make = () => [dueItem(typedSpec('日')), ...reviews(4)(), tomorrow(), ...reviews(2)()];
    const taken = answer(load(make), text('sun'));
    if (taken.phase !== 'feedback') throw new Error('no feedback');
    const { answerKey } = taken.feedback;
    const refused = sessionReducer(taken, { type: 'confirmed', answerKey, correct: false });
    expect(names(next(refused))).toEqual(['x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x1', 'x8']);
  });
});

describe('sessionReducer with a new word (W10-7)', () => {
  const done = { answers: 1, firstTryCorrect: false, correct: false };
  const cardOf = (step: Step) =>
    step.kind === 'lesson' ? `card ${step.item.facet}` : nameOf(step);
  const steps = (state: SessionState) =>
    state.phase === 'loading' || state.phase === 'summary'
      ? []
      : [cardOf(state.step), ...state.rest.map(cardOf)];
  // x1 reading, x2 meaning choice, x3 meaning typed.
  const make = (cardOn: 'context' | 'word_meaning') => () => [
    ...newWord(cardOn),
    dueItem(typedSpec('人')),
  ];
  const cases = [
    {
      cardOn: 'context',
      order: ['x1', 'x4', 'x2', 'x3'],
      shows: ['card context', 'x1', 'x4', 'x2', 'x3'],
    },
    {
      cardOn: 'word_meaning',
      order: ['x2', 'x4', 'x1', 'x3'],
      shows: ['card word_meaning', 'x2', 'x4', 'x1', 'x3'],
    },
  ] as const;

  it.each(cases)('one card, before the first question ($cardOn)', ({ cardOn, order, shows }) => {
    let state = load(make(cardOn), { order: [...order] });
    expect(steps(state)).toEqual(shows);
    expect(exercisesLeft(state)).toBe(4);
    expect(reasonOf({ ...(state as Extract<SessionState, { phase: 'lesson' }>).step })).toBe(
      'CONTEXT_UNLOCK',
    );
    state = next(state);
    expect(state).toMatchObject({ phase: 'answering', step: { exercise: { id: order[0] } } });
  });

  it.each(cases)('loaded again before any answer, the card is back ($cardOn)', (c) => {
    const { cardOn, order, shows } = c;
    const progress = { x4: done };
    const state = load(make(cardOn), { order: [...order], progress });
    expect(steps(state)).toEqual(shows.filter((name) => name !== 'x4'));
  });

  it.each(cases)('after an answer about either item, no card ($cardOn)', ({ cardOn, order }) => {
    for (const id of ['x1', 'x2', 'x3']) {
      const state = load(make(cardOn), { order: [...order], progress: { [id]: done } });
      expect(steps(state).filter((name) => name.startsWith('card'))).toEqual([]);
    }
  });

  it('a missed choice comes back without the card', () => {
    let state = next(load(make('word_meaning'), { order: ['x2', 'x4', 'x1', 'x3'] }));
    state = next(answer(state, { kind: 'choice', optionId: '1' }));
    expect(steps(state)).toEqual(['x4', 'x1', 'x2', 'x3']);
  });
});

describe('sessionReducer with an item taught again (W10-5)', () => {
  const done = { answers: 1, firstTryCorrect: true, correct: true };
  const missed = { answers: 1, firstTryCorrect: false, correct: false };
  const cardOf = (step: Step) =>
    step.kind === 'lesson' ? `card ${step.item.itemId} ${step.item.facet}` : nameOf(step);
  const steps = (state: SessionState) =>
    state.phase === 'loading' || state.phase === 'summary'
      ? []
      : [cardOf(state.step), ...state.rest.map(cardOf)];
  const cards = (state: SessionState) => steps(state).filter((name) => name.startsWith('card'));

  describe('a kanji', () => {
    // x1 its choice, x2 its typed question, x3 and x4 other reviews.
    const make = () => [againKanji('日'), dueItem(typedSpec('人')), dueItem(typedSpec('海'))];
    const order = ['x3', 'x1', 'x4', 'x2'];

    it('its card comes right before its first question, and it is no repeat', () => {
      let state = load(make, { order });
      expect(steps(state)).toEqual(['x3', 'card 日 meaning', 'x1', 'x4', 'x2']);
      state = right(state);
      if (state.phase !== 'lesson') throw new Error('no card');
      expect(reasonOf(state.step)).toBe('RETEACH');
      state = next(state);
      expect(state).toMatchObject({ phase: 'answering', step: { repeat: false } });
    });

    it('loaded again the card is there until the kanji has an answer', () => {
      const after = (progress: Record<string, typeof done>) =>
        steps(load(make, { order, progress }));
      expect(after({ x3: done, x4: missed })).toEqual(['card 日 meaning', 'x1', 'x2']);
      expect(after({ x1: done })).toEqual(['x3', 'x4', 'x2']);
      expect(after({ x1: missed })).toEqual(['x3', 'x1', 'x4', 'x2']);
    });
  });

  describe('a word', () => {
    // x1 reading, x2 meaning choice, x3 meaning typed, x4 another review.
    const both = (cardOn: 'context' | 'word_meaning') => () => [
      ...againWord(cardOn),
      dueItem(typedSpec('人')),
    ];

    it.each([
      ['context', ['x1', 'x4', 'x2', 'x3']],
      ['word_meaning', ['x2', 'x4', 'x1', 'x3']],
    ] as const)('one card for both items (%s first), until either has an answer', (cardOn, ids) => {
      const order = [...ids];
      const card = `card 1379430 ${cardOn}`;
      expect(steps(load(both(cardOn), { order }))).toEqual([card, ...order]);
      expect(cards(load(both(cardOn), { order, progress: { x4: done } }))).toEqual([card]);
      for (const id of ['x1', 'x2', 'x3'])
        for (const progress of [{ [id]: done }, { [id]: missed }])
          expect(cards(load(both(cardOn), { order, progress })), id).toEqual([]);
    });

    it('an answer to its ordinary question does not hide the card', () => {
      // The reading (x1) is only due; the meaning (x2, x3) is taught again.
      const meaning = () => againWord('word_meaning', ['word_meaning']);
      const order = ['x1', 'x2', 'x3'];
      const card = 'card 1379430 word_meaning';
      expect(steps(load(meaning, { order }))).toEqual(['x1', card, 'x2', 'x3']);
      for (const progress of [{ x1: done }, { x1: missed }])
        expect(steps(load(meaning, { order, progress }))).toEqual([card, 'x2', 'x3']);
      for (const progress of [{ x2: missed }, { x1: done, x2: done }])
        expect(cards(load(meaning, { order, progress }))).toEqual([]);

      // And the other way round: the meaning (x3, typed) is only due.
      const reading = () => againWord('context', ['context']);
      const turned = load(reading, { order: ['x3', 'x1'], progress: { x3: done } });
      expect(steps(turned)).toEqual(['card 1379430 context', 'x1']);
    });

    it('a missed choice comes back without the card', () => {
      let state = next(load(both('word_meaning'), { order: ['x2', 'x4', 'x1', 'x3'] }));
      state = next(answer(state, { kind: 'choice', optionId: '1' }));
      expect(steps(state)).toEqual(['x4', 'x1', 'x2', 'x3']);
    });
  });
});

describe('a second try after another real reading (W11-1 AC 1 and 3)', () => {
  const ALT = text('myounichi');
  const RIGHT = text('ashita');
  const again = { kind: 'dont_know' } as const;
  /** 明日 as x1, then `n` reviews. */
  const word = (n = 2) => load(() => [dueItem(readingSpec), ...reviews(n)()]);
  const give = (state: SessionState, answerKey: string, response: AnswerResponse) =>
    sessionReducer(state, { type: 'answered', answerKey, response });
  const confirm = (state: SessionState, answerKey: string, correct: boolean) =>
    sessionReducer(state, { type: 'confirmed', answerKey, correct });
  const retrying = (n?: number) => give(word(n), 'first', ALT);
  const after = (response: AnswerResponse, n?: number) => give(retrying(n), 'second', response);
  const feedbackOf = (state: SessionState) => {
    if (state.phase !== 'feedback') throw new Error(`no feedback but ${state.phase}`);
    return state.feedback;
  };

  it('asks the same question again at once, with nothing decided yet', () => {
    const before = word();
    const state = give(before, 'first', ALT);
    expect(state).toMatchObject({
      phase: 'retrying',
      step: { exercise: { id: 'x1' }, repeat: false },
      firstTry: { answerKey: 'first', response: ALT, graded: { result: 'alt_valid' } },
    });
    expect(names(state)).toEqual(['x1', 'x2', 'x3']);
    // The question is still to answer.
    expect(exercisesLeft(state)).toBe(exercisesLeft(before));
  });

  it('only for another real reading: a wrong or right answer goes to the feedback', () => {
    for (const response of [wrong, again, RIGHT]) {
      const state = give(word(), 'first', response);
      expect(state.phase).toBe('feedback');
      expect(feedbackOf(state).secondTry).toBeFalsy();
    }
  });

  it.each([
    ['right', RIGHT, true],
    ['wrong', wrong, false],
    ['"I don\'t know"', again, false],
    ['the other reading again', ALT, false],
  ])('%s: one second try, then the feedback, and it comes back', (_name, response, correct) => {
    const state = after(response, 5);
    expect(state).toMatchObject({
      phase: 'feedback',
      step: { exercise: { id: 'x1' } },
      feedback: { answerKey: 'second', response, secondTry: true, correct, returns: true },
    });
    expect(exercisesLeft(state)).toBe(6);
    const shown = next(state);
    // As after any miss: behind five others, as a repeat.
    expect(names(shown)).toEqual(['x2', 'x3', 'x4', 'x5', 'x6', 'x1']);
    let later = shown;
    for (let i = 0; i < 5; i++) later = right(later);
    expect(later).toMatchObject({ phase: 'answering', step: { repeat: true } });
  });

  it('a later showing has a second try of its own, and then the question is over', () => {
    let state = next(after(RIGHT, 0));
    expect(state).toMatchObject({ phase: 'answering', step: { repeat: true } });
    state = give(state, 'third', ALT);
    expect(state).toMatchObject({ phase: 'retrying', firstTry: { answerKey: 'third' } });
    state = give(state, 'fourth', wrong);
    expect(state).toMatchObject({
      feedback: { secondTry: true, correct: false, returns: false },
    });
    expect(next(state)).toEqual({ phase: 'summary' });
  });

  it('nothing but an answer or the verdict on the first one ends it', () => {
    const state = retrying();
    expect(next(state)).toBe(state);
    if (state.phase === 'loading' || state.phase === 'summary') throw new Error('no step');
    expect(sessionReducer(state, { type: 'skipped', item: state.step.item })).toBe(state);
    expect(confirm(state, 'first', false)).toBe(state);
    expect(confirm(state, 'other', true)).toBe(state);
  });

  it('the server calls the first answer right during the second try: right, and no return', () => {
    const state = confirm(retrying(), 'first', true);
    expect(state).toMatchObject({
      phase: 'feedback',
      step: { exercise: { id: 'x1' } },
      feedback: { answerKey: 'first', response: ALT, correct: true, returns: false },
    });
    expect(feedbackOf(state).secondTry).toBeFalsy();
    expect(names(next(state))).toEqual(['x2', 'x3']);
  });

  it('the server calls the first answer right after the second: right, and no return', () => {
    for (const response of [RIGHT, wrong]) {
      const state = confirm(after(response), 'first', true);
      expect(state).toMatchObject({
        phase: 'feedback',
        feedback: { correct: true, returns: false },
      });
      expect(names(next(state))).toEqual(['x2', 'x3']);
      const unchanged = after(response);
      expect(confirm(unchanged, 'first', false)).toBe(unchanged);
    }
  });

  it("the server's verdict on the second answer never changes whether it comes back", () => {
    for (const [response, correct] of [
      [RIGHT, false],
      [wrong, true],
    ] as const) {
      const state = after(response);
      expect(confirm(state, 'second', !correct)).toBe(state);
      const overruled = confirm(state, 'second', correct);
      expect(overruled).toMatchObject({ feedback: { secondTry: true, correct, returns: true } });
      expect(names(next(overruled))).toEqual(['x2', 'x3', 'x1']);
      // The verdict on the first answer still counts after that, and decides alone.
      const both = confirm(overruled, 'first', true);
      expect(both).toMatchObject({ feedback: { correct: true, returns: false } });
      const turned = confirm(confirm(state, 'first', true), 'second', correct);
      expect(names(next(turned))).toEqual(['x2', 'x3']);
    }
  });
});

describe('easier questions after many misses (W11-1 AC 4 and 5)', () => {
  const KANJI = [...'一人年大十海山川田森犬空水火'];
  /** x1 to x8, which are answered first. Then 0.95 and 0.9 stay for the end, and 0.8 is next. */
  const RECALLS = [...Array<number>(8).fill(0.2), 0.5, 0.6, 0.8, 0.7, 0.95, 0.9];
  type Item = ReturnType<typeof dueItem>;
  const due = (n: number, recall = RECALLS[n - 1]!): Item => ({
    ...dueItem(typedSpec(KANJI[n - 1]!, ['meaning'])),
    recall,
  });
  const all =
    (over: Record<number, () => Item> = {}) =>
    () =>
      RECALLS.map((_, i) => over[i + 1]?.() ?? due(i + 1));
  const idOf = (state: SessionState) => names(state)[0]!;
  const miss = (state: SessionState) => next(answer(state, wrong));
  /** Goes on until x8 is answered: those named wrong, all others, repeats too, right. */
  const answerEight = (start: SessionState, missed: readonly string[]) => {
    let state = start;
    for (const seen = new Set<string>(); seen.size < 8;) {
      if (state.phase !== 'answering') throw new Error(`no question but ${state.phase}`);
      const id = idOf(state);
      const isMiss = missed.includes(id) && !seen.has(id);
      seen.add(id);
      state = isMiss ? miss(state) : right(state);
    }
    return state;
  };
  const PLANNED = ['x9', 'x10', 'x11', 'x12', 'x13', 'x14'];
  const EASIER = ['x11', 'x9', 'x10', 'x12', 'x13', 'x14'];

  it('with 5 of the last 8 first answers right, the easiest review but two is next', () => {
    expect(names(answerEight(load(all()), ['x1', 'x2', 'x3']))).toEqual(EASIER);
    expect(names(answerEight(load(all()), ['x1', 'x2']))).toEqual(PLANNED);
  });

  it('at most every second one, and not before eight answers', () => {
    // 3 misses in the first 7 answers change nothing yet: `answerEight` ends right behind x8.
    let state = load(all());
    const shown: string[] = [];
    for (let i = 0; i < 12; i++) {
      shown.push(idOf(state));
      state = i < 4 ? miss(state) : right(state);
    }
    expect(shown).toEqual(['x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x1', 'x2', 'x3', 'x4', 'x7', 'x8']);
    expect(names(state)).toEqual(EASIER);
    // 5 of the last 8 are right, but the last question was an easier one.
    state = right(state);
    expect(names(state)).toEqual(['x9', 'x10', 'x12', 'x13', 'x14']);
    // Missed: 5 of 8 again. x9 waits at the end, and the next easier one is x12.
    state = miss(state);
    expect(names(state)).toEqual(['x12', 'x10', 'x13', 'x14', 'x9']);
  });

  it('answers to questions that came back do not count', () => {
    // x1 and x2 are missed twice: with the repeats only 4 of the last 8 would be right.
    let state = load(all());
    for (const seen = new Set<string>(); !seen.has('x8');) {
      const id = idOf(state);
      seen.add(id);
      state = ['x1', 'x2'].includes(id) ? miss(state) : right(state);
    }
    expect(names(state)).toEqual(PLANNED);
  });

  describe('the third miss decides', () => {
    const script = (third: (state: SessionState) => SessionState) => {
      let state = load(all({ 3: () => ({ ...dueItem(readingSpec), recall: 0.2 }) }));
      state = third(miss(miss(state)));
      for (const seen = new Set(['x1', 'x2', 'x3']); seen.size < 8;) {
        seen.add(idOf(state));
        state = right(state);
      }
      return names(state);
    };
    const give = (state: SessionState, answerKey: string, value: string) =>
      sessionReducer(state, { type: 'answered', answerKey, response: text(value) });
    const calledRight = (state: SessionState, answerKey: string) =>
      sessionReducer(state, { type: 'confirmed', answerKey, correct: true });

    it('a right second try still counts as a miss', () => {
      const second = (s: SessionState) => give(give(s, 'one', 'myounichi'), 'two', 'ashita');
      expect(script((s) => next(second(s)))).toEqual(EASIER);
      expect(script((s) => next(calledRight(second(s), 'one')))).toEqual(PLANNED);
      expect(script((s) => next(calledRight(give(s, 'one', 'myounichi'), 'one')))).toEqual(PLANNED);
    });

    it("the server's verdict counts, if it comes before the learner goes on", () => {
      expect(script((s) => next(give(s, 'one', 'nonsense')))).toEqual(EASIER);
      expect(script((s) => next(calledRight(give(s, 'one', 'nonsense'), 'one')))).toEqual(PLANNED);
    });
  });

  it('not right after a related question', () => {
    const state = load(
      all({
        8: () => ({ ...dueItem(readingSpec), recall: 0.2 }),
        11: () => ({ ...dueItem(typedSpec('日')), recall: 0.8 }),
      }),
    );
    // 明日 is x8; x11 is 日, so x12 comes first.
    expect(names(answerEight(state, ['x1', 'x2', 'x3']))).toEqual([
      ...['x12', 'x9', 'x10', 'x11', 'x13', 'x14'],
    ]);
  });

  it('never between a card and its question, and cards are no turn of their own', () => {
    const make = () => [
      ...RECALLS.slice(0, 8).map((_, i) => due(i + 1)),
      { ...newKanji('日'), recall: null },
      ...[due(11), due(12), due(13), due(14)],
    ];
    // x9 and x10 are the questions of 日.
    let state = answerEight(load(make), ['x1', 'x2', 'x3', 'x4']);
    expect(names(state)).toEqual(['x11', 'card', 'x9', 'x10', 'x12', 'x13', 'x14']);
    state = right(state);
    expect(state.phase).toBe('lesson');
    expect(names(next(state))).toEqual(['x9', 'x10', 'x12', 'x13', 'x14']);
  });

  it('a session without recall, or of new items only, goes on as planned', () => {
    const without = () =>
      all()().map((item) => {
        const old = { ...item };
        delete old.recall;
        return old;
      });
    expect(names(answerEight(load(without), ['x1', 'x2', 'x3', 'x4']))).toEqual(PLANNED);
    const fresh = () => all()().map((item) => ({ ...item, recall: null }));
    expect(names(answerEight(load(fresh), ['x1', 'x2', 'x3', 'x4']))).toEqual(PLANNED);
  });

  it('after a reload the count starts again', () => {
    const missed = { answers: 1, firstTryCorrect: false, correct: false };
    const progress = Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [`x${i + 1}`, missed] as const),
    );
    const state = load(all(), { progress });
    expect(names(state)).toEqual(PLANNED);
    expect(names(right(state))).toEqual(PLANNED.slice(1));
  });
});
