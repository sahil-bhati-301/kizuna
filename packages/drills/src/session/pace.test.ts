import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as drills from '../index.js';
import { paceNext, putBack, REPEAT_AFTER, returns, type SessionStep } from './index.js';

// W11-1 AC4: after many misses an easier review comes first. Pure, and it only reorders.

interface Named extends SessionStep {
  readonly name: string;
  /** What it is about: `a` and `b` are kanji, `ab` a word written with both. */
  readonly about: string;
}
const isRelated = (x: Named, y: Named) => x.about.includes(y.about) || y.about.includes(x.about);

let count = 0;
/** A typed review that is related to nothing, unless `about` says so. */
const review = (name: string, recall?: number | null, about = `#${++count};`): Named => ({
  ...{ name, about, item: {}, input: 'typed', repeat: false },
  ...(recall !== undefined && { recall }),
});
const fresh = (name: string) => review(name, null);
const again = (step: Named): Named => ({ ...step, repeat: true });
/** The steps of one item: `card`, `choice`, `typed`. */
const itemOf = (
  inputs: readonly Named['input'][],
  recall: number | null,
  about = `#${++count};`,
): Named[] => {
  const item = {};
  return inputs.map((input) => ({ name: input, about, item, input, repeat: false, recall }));
};
const names = (steps: readonly Named[]) => steps.map((s) => s.name);

/** Right and wrong as in "rrwr", the oldest first. */
const answers = (list: string) => [...list].map((letter) => letter === 'r');
/** 5 of 8 right: 62.5%. */
const LOW = answers('wrwrwrrr');
/** 6 of 8 right: 75%. */
const ENOUGH = answers('wrrwrrrr');

const pace = (
  waiting: readonly Named[],
  over: Partial<Parameters<typeof paceNext<Named>>[0]> = {},
) => paceNext({ waiting, recent: LOW, shown: [], lastWasEasier: false, isRelated, ...over });
const expectUnchanged = (result: ReturnType<typeof pace>, waiting: readonly Named[]) => {
  expect(names(result.waiting)).toEqual(names(waiting));
  expect(result.easier).toBe(false);
};
/** `y` and `z` are the easiest two, which stay for the end; `b` is the easiest of the others. */
const plain = () => [
  ...[review('a', 0.3), review('b', 0.8), review('c', 0.5)],
  ...[review('y', 0.9), review('z', 0.95)],
];

it('the main entry has the same functions', () => {
  expect(drills.paceNext).toBe(paceNext);
  expect(drills.putBack).toBe(putBack);
  expect(drills.returns).toBe(returns);
  expect(drills.REPEAT_AFTER).toBe(REPEAT_AFTER);
});

describe('paceNext: when it helps', () => {
  it('with 5 of the last 8 right it does, with 6 of 8 it does not', () => {
    const waiting = plain();
    const { waiting: next, easier } = pace(waiting);
    expect(names(next)).toEqual(['b', 'a', 'c', 'y', 'z']);
    expect(easier).toBe(true);
    expect(next[0]).toBe(waiting[1]);
    expectUnchanged(pace(waiting, { recent: ENOUGH }), waiting);
  });

  it('fewer than 8 answers change nothing, and only the last 8 count', () => {
    const waiting = plain();
    for (const recent of ['', 'w', 'wwwwwww'])
      expectUnchanged(pace(waiting, { recent: answers(recent) }), waiting);
    expect(pace(waiting, { recent: answers('wwwwwwww') }).easier).toBe(true);
    expectUnchanged(pace(waiting, { recent: [...answers('wwwww'), ...ENOUGH] }), waiting);
    expect(pace(waiting, { recent: [...answers('rrrrrrrr'), ...LOW] }).easier).toBe(true);
  });

  it('never twice in a row', () => {
    const waiting = plain();
    expectUnchanged(pace(waiting, { lastWasEasier: true }), waiting);
  });
});

describe('paceNext: which review', () => {
  it('leaves the two easiest where they are, wherever that is', () => {
    const waiting = [
      ...[review('a', 0.3), review('z', 0.95), review('c', 0.5)],
      ...[review('y', 0.9), review('b', 0.8)],
    ];
    expect(names(pace(waiting).waiting)).toEqual(['b', 'a', 'z', 'c', 'y']);
  });

  it('with one or two reviews, or none, changes nothing', () => {
    const waiting = [fresh('n'), review('y', 0.9), review('z', 0.95)];
    expectUnchanged(pace(waiting), waiting);
    expectUnchanged(pace(waiting.slice(0, 2)), waiting.slice(0, 2));
    expectUnchanged(pace([]), []);
  });

  it('of equal ones the later stays for the end, and the earlier comes first', () => {
    const same = ['a', 'b', 'c', 'd'].map((name) => review(name, 0.8));
    expect(names(pace([review('h', 0.1), ...same]).waiting)).toEqual(['a', 'h', 'b', 'c', 'd']);
  });

  it('may be the next one already: that counts as an easier one', () => {
    const waiting = [review('b', 0.8), review('a', 0.3), review('y', 0.9), review('z', 0.95)];
    const result = pace(waiting);
    expect(names(result.waiting)).toEqual(['b', 'a', 'y', 'z']);
    expect(result.easier).toBe(true);
  });

  it('repeats, new items and items of older sessions are no reviews', () => {
    const others = [again(review('r', 0.99)), fresh('n'), review('old')];
    const waiting = [review('a', 0.3), ...others, ...plain().slice(1)];
    expect(names(pace(waiting).waiting)).toEqual(['b', 'a', 'r', 'n', 'old', 'c', 'y', 'z']);
    expectUnchanged(pace([...others, ...plain().slice(3)]), [...others, ...plain().slice(3)]);
  });

  it('a recall of 0 is a recall', () => {
    const waiting = [fresh('n'), review('a', 0), review('y', 0), review('z', 0)];
    expect(names(pace(waiting).waiting)).toEqual(['a', 'n', 'y', 'z']);
  });
});

describe('paceNext: what is ready', () => {
  const end = () => [review('y', 0.96), review('z', 0.97)];

  it('a typed question waits for its choice, which may come forward', () => {
    const [choice, typed] = itemOf(['choice', 'typed'], 0.7);
    const late = [review('a', 0.3), choice!, review('c', 0.5), typed!, ...end()];
    expect(names(pace(late).waiting)).toEqual(['choice', 'a', 'c', 'typed', 'y', 'z']);
    // The choice was missed: it is a repeat now, and the typed one still waits for it.
    const between = [fresh('n'), review('c', 0.5)];
    const missed = [review('a', 0.3), again(choice!), ...between, typed!, ...end()];
    expect(names(pace(missed).waiting)).toEqual(['c', 'a', 'choice', 'n', 'typed', 'y', 'z']);
  });

  it('a question never comes before its own card, or that of a related one', () => {
    const taught = itemOf(['card', 'choice', 'typed'], 0.9);
    const waiting = [review('a', 0.3), ...taught, review('c', 0.5), ...end()];
    expect(names(pace(waiting).waiting)).toEqual([
      ...['c', 'a', 'card', 'choice', 'typed', 'y', 'z'],
    ]);
    const word = itemOf(['card', 'choice'], null, 'ab');
    const other = [review('o', 0.1), ...word, review('p', 0.2), review('k', 0.9, 'a')];
    const { waiting: next } = pace([...other, review('c', 0.5), ...end()]);
    expect(names(next)).toEqual(['c', 'o', 'card', 'choice', 'p', 'k', 'y', 'z']);
    // Once the card has been shown, only neighbours matter.
    const shown = [review('o', 0.1), word[1]!, review('p', 0.2), review('k', 0.9, 'a'), ...end()];
    expect(names(pace(shown).waiting)).toEqual(['k', 'o', 'choice', 'p', 'y', 'z']);
  });

  it('may come before a card that is next, never between it and its question', () => {
    const waiting = [...itemOf(['card', 'choice'], null), review('b', 0.8), ...end()];
    expect(names(pace(waiting).waiting)).toEqual(['b', 'card', 'choice', 'y', 'z']);
  });

  it('not right after a related one', () => {
    const waiting = [
      ...[review('a', 0.3), review('b', 0.8, 'a')],
      ...[review('c', 0.5), review('y', 0.9), review('z', 0.95)],
    ];
    const last = review('last', 0.5, 'ab');
    expect(names(pace(waiting, { shown: [last] }).waiting)).toEqual(['c', 'a', 'b', 'y', 'z']);
    expect(names(pace(waiting, { shown: [review('last', 0.5)] }).waiting)[0]).toBe('b');
  });

  it('not with fewer than five others after a related one, unless it is next anyway', () => {
    const waiting = [
      ...[review('a', 0.3), review('b', 0.8, 'a'), review('c', 0.5)],
      ...[review('y', 0.9), review('z', 0.95)],
    ];
    const others = [1, 2, 3, 4].map((n) => review(`s${n}`, 0.5));
    const word = review('w', 0.5, 'ab');
    expect(names(pace(waiting, { shown: [word, ...others] }).waiting)[0]).toBe('c');
    const shown = [word, ...others, review('s5', 0.5)];
    expect(names(pace(waiting, { shown }).waiting)[0]).toBe('b');
  });

  it('not closer before a related one that waits', () => {
    const waiting = [
      ...[review('o', 0.1), review('w', 0.2, 'ab'), review('p', 0.1), review('q', 0.1)],
      ...[review('b', 0.8, 'a'), review('c', 0.5), review('y', 0.9), review('z', 0.95)],
    ];
    expect(names(pace(waiting).waiting)[0]).toBe('c');
  });

  it('not right before a related one, looking past a card', () => {
    const rest = () => [
      ...[review('o', 0.1), review('b', 0.8, 'a'), review('p', 0.2)],
      ...[review('c', 0.5), ...end()],
    ];
    const question = [review('w', 0.05, 'ab'), ...rest()];
    expect(names(pace(question).waiting)[0]).toBe('c');
    // The card is about something else than the question `b`, and so is the question behind it.
    const unrelated = [...itemOf(['card', 'choice'], null), ...rest()];
    expect(names(pace(unrelated).waiting)[0]).toBe('b');
  });

  it('not if two related ones would close up behind it, looking past a card', () => {
    const open = [
      ...[review('o', 0.1), review('k', 0.2, 'a'), review('b', 0.8)],
      ...[review('w', 0.3, 'ab'), review('c', 0.5), ...end()],
    ];
    expect(names(pace(open).waiting)[0]).toBe('c');
    const [card, choice] = itemOf(['card', 'choice'], null, 'ab');
    const withCard = [...open.slice(0, 3), card!, choice!, review('c', 0.5), ...end()];
    expect(names(pace(withCard).waiting)[0]).toBe('c');
  });

  it('a pair that is there already is not new', () => {
    // `b` is next already, right after a related one: nothing moves, so nothing gets worse.
    const waiting = [review('b', 0.8, 'a'), review('c', 0.5), ...end()];
    const result = pace(waiting, { shown: [review('last', 0.5, 'a')] });
    expect(names(result.waiting)).toEqual(['b', 'c', 'y', 'z']);
    expect(result.easier).toBe(true);
  });

  it('none ready: nothing changes', () => {
    const waiting = [
      ...[review('o', null), review('b', 0.8, 'a'), review('c', 0.5, 'ab')],
      ...end(),
    ];
    expectUnchanged(pace(waiting, { shown: [review('last', 0.5, 'ab')] }), waiting);
  });
});

describe('paceNext, for random sessions', () => {
  /** The groups of an item that stay together: a card with the question after it. */
  const SHAPES: readonly {
    readonly groups: readonly (readonly Named['input'][])[];
    readonly isNew: boolean;
  }[] = [
    { groups: [['typed']], isNew: false },
    { groups: [['typed']], isNew: false },
    { groups: [['choice'], ['typed']], isNew: false },
    { groups: [['card', 'choice'], ['typed']], isNew: false },
    { groups: [['card', 'typed']], isNew: false },
    { groups: [['card', 'choice'], ['typed']], isNew: true },
  ];
  const about = fc.constantFrom('a', 'b', 'c', 'ab', 'bc', ...'defghijk');
  const unit = fc.record({
    shape: fc.constantFrom(...SHAPES),
    about,
    recall: fc.oneof(
      { weight: 5, arbitrary: fc.integer({ min: 0, max: 10 }).map((n) => n / 10) },
      { weight: 1, arbitrary: fc.constant(undefined) },
    ),
    /** Whether its first question was missed before; its card is gone then. */
    wasMissed: fc.boolean().chain((b) => (b ? fc.boolean() : fc.constant(false))),
  });
  const waitingList = fc.array(unit, { maxLength: 12, size: 'max' }).chain((units) => {
    const all = units.map(({ shape, recall, wasMissed, ...u }, n) => {
      const item = {};
      return shape.groups.map((group, g) =>
        group
          .filter((input) => !wasMissed || input !== 'card')
          .map((input): Named => {
            const repeat = wasMissed && g === 0;
            const value = shape.isNew ? null : recall;
            const name = `${n} ${input}`;
            const step = { ...u, name, item, input, repeat };
            return value === undefined ? step : { ...step, recall: value };
          }),
      );
    });
    const turns = all.flatMap((groups, n) => groups.map(() => n));
    return fc.shuffledSubarray(turns, { minLength: turns.length }).map((order) => {
      const left = all.map((groups) => [...groups]);
      return order.flatMap((n) => left[n]!.shift()!);
    });
  });
  const input = fc.record({
    waiting: waitingList,
    recent: fc.array(
      fc.integer({ min: 0, max: 9 }).map((n) => n < 5),
      { minLength: 4, maxLength: 16, size: 'max' },
    ),
    shown: fc.array(
      about.map((a) => review('shown', 0.5, a)),
      { maxLength: 8 },
    ),
    lastWasEasier: fc.integer({ min: 0, max: 3 }).map((n) => n === 0),
  });
  const runs = { numRuns: 1000 };

  /** The related neighbours among the questions, the one just answered included. */
  const closePairs = (shown: readonly Named[], waiting: readonly Named[]) => {
    const questions = [...shown, ...waiting.filter((s) => s.input !== 'card')];
    return questions.flatMap((step, i): [Named, Named][] => {
      const next = questions[i + 1];
      return next && isRelated(step, next) ? [[step, next]] : [];
    });
  };
  const hasPair = (pairs: readonly (readonly [Named, Named])[], [x, y]: readonly [Named, Named]) =>
    pairs.some(([p, q]) => (p === x && q === y) || (p === y && q === x));
  const makesNewPair = (
    shown: readonly Named[],
    before: readonly Named[],
    after: readonly Named[],
  ) => {
    const known = closePairs(shown, before);
    return closePairs(shown, after).some((pair) => !hasPair(known, pair));
  };
  /** Whether the step gets closer to a related question, with fewer than 5 others in between. */
  const comesTooClose = (shown: readonly Named[], waiting: readonly Named[], step: Named) => {
    const list = (steps: readonly Named[]) => [
      ...shown,
      ...steps.filter((s) => s.input !== 'card'),
    ];
    const [before, after] = [list(waiting), list(toFront(waiting, step))];
    const between = (all: readonly Named[], s: Named) =>
      Math.abs(all.indexOf(s) - all.indexOf(step)) - 1;
    return before.some(
      (s) =>
        s !== step &&
        isRelated(s, step) &&
        between(after, s) < 5 &&
        between(after, s) < between(before, s),
    );
  };
  const isReview = (s: Named) =>
    s.input !== 'card' && !s.repeat && s.recall !== undefined && s.recall !== null;
  /** The two easiest; of equal ones the later. */
  const keptOf = (waiting: readonly Named[]) =>
    waiting
      .filter(isReview)
      .toReversed()
      .sort((x, y) => y.recall! - x.recall!)
      .slice(0, 2);
  const toFront = (waiting: readonly Named[], step: Named) => [
    step,
    ...waiting.filter((s) => s !== step),
  ];

  it('moves at most one review to the front, and changes no input', () => {
    fc.assert(
      fc.property(input, (given) => {
        const copy = [...given.waiting];
        Object.freeze(given.waiting);
        Object.freeze(given.recent);
        const { waiting, easier } = paceNext({ ...given, isRelated });
        expect(given.waiting).toEqual(copy);
        expect(waiting).toHaveLength(copy.length);
        const expected = easier ? toFront(copy, waiting[0]!) : copy;
        waiting.forEach((step, i) => expect(step).toBe(expected[i]));
        if (easier) expect(isReview(waiting[0]!)).toBe(true);
        // The same again: no clock, no chance.
        expect(paceNext({ ...given, isRelated })).toEqual({ waiting, easier });
      }),
      runs,
    );
  });

  it('keeps cards, choices, related questions and the two easiest in their places', () => {
    fc.assert(
      fc.property(input, (given) => {
        const { waiting, easier } = paceNext({ ...given, isRelated });
        waiting.forEach((step, i) => {
          if (step.input === 'card') expect(waiting[i + 1]!.item).toBe(step.item);
          if (step.input === 'typed')
            expect(waiting.slice(i).some((s) => s.item === step.item && s.input === 'choice')).toBe(
              false,
            );
        });
        expect(makesNewPair(given.shown, given.waiting, waiting)).toBe(false);
        if (easier) expect(comesTooClose(given.shown, given.waiting, waiting[0]!)).toBe(false);
        if (easier) expect(keptOf(given.waiting)).not.toContain(waiting[0]);
      }),
      runs,
    );
  });

  it('takes the easiest review that is ready, exactly when it should help', () => {
    let helped = 0;
    fc.assert(
      fc.property(input, (given) => {
        const { waiting, recent, shown, lastWasEasier } = given;
        const result = paceNext({ ...given, isRelated });
        const rightOfLast = recent.slice(-8).filter(Boolean).length;
        // 70% of 8 is 5.6.
        const needsHelp = recent.length >= 8 && rightOfLast <= 5 && !lastWasEasier;
        const kept = keptOf(waiting);
        const ready = waiting.filter((step, i) => {
          if (!isReview(step) || kept.includes(step)) return false;
          const earlier = waiting.slice(0, i);
          if (earlier.some((s) => s.item === step.item)) return false;
          if (earlier.some((s) => s.input === 'card' && isRelated(s, step))) return false;
          return (
            !makesNewPair(shown, waiting, toFront(waiting, step)) &&
            !comesTooClose(shown, waiting, step)
          );
        });
        const best = Math.max(...ready.map((s) => s.recall!));
        const chosen = needsHelp ? ready.find((s) => s.recall === best) : undefined;
        expect(result.easier).toBe(chosen !== undefined);
        if (chosen) {
          helped++;
          expect(result.waiting[0]).toBe(chosen);
        }
      }),
      { numRuns: 2000 },
    );
    expect(helped).toBeGreaterThan(100);
  });
});
