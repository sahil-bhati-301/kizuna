import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { putBack, returns, type Step } from './session.js';

// W09-4 AC2: a missed question comes back as on the session screen (`apps/web`,
// `session-machine.ts`). The lists here are those of its test, `session-machine.test.ts`.

interface Named extends Step {
  readonly name: string;
}
const review = (name: string): Named => ({ name, item: {}, input: 'typed', repeat: false });
/** The choice and the typed question of one new item. */
const pair = (choice: string, typed: string): [Named, Named] => {
  const item = {};
  return [
    { name: choice, item, input: 'choice', repeat: false },
    { name: typed, item, input: 'typed', repeat: false },
  ];
};
const names = (steps: readonly Named[]) => steps.map((s) => s.name);
const reviews = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => review(`x${from + i}`));

describe('putBack', () => {
  it('puts a missed question behind five others, as a repeat', () => {
    const missed = review('x1');
    const steps = putBack(missed, reviews(2, 7));
    expect(names(steps)).toEqual(['x2', 'x3', 'x4', 'x5', 'x6', 'x1', 'x7']);
    expect(steps[5]).toEqual({ ...missed, repeat: true });
    expect(steps[5]!.item).toBe(missed.item);
    expect(steps.filter((s) => s.repeat)).toHaveLength(1);
  });

  it('puts it last when fewer than five are left', () => {
    expect(names(putBack(review('x1'), reviews(2, 3)))).toEqual(['x2', 'x3', 'x1']);
    expect(names(putBack(review('x1'), reviews(2, 6)))).toEqual([
      ...['x2', 'x3', 'x4', 'x5', 'x6'],
      'x1',
    ]);
    expect(names(putBack(review('x1'), []))).toEqual(['x1']);
  });

  it('moves the typed question behind its missed choice, with as many others between', () => {
    const [choice, typed] = pair('x1', 'x2');
    const steps = putBack(choice, [...reviews(3, 7), typed, ...reviews(8, 14)]);
    expect(names(steps)).toEqual([
      ...['x3', 'x4', 'x5', 'x6', 'x7', 'x1'],
      ...['x8', 'x9', 'x10', 'x11', 'x12', 'x2', 'x13', 'x14'],
    ]);
    expect(steps.find((s) => s.name === 'x2')).toEqual(typed);
  });

  it('keeps the two next to each other when nothing was between them', () => {
    const [choice, typed] = pair('x1', 'x2');
    expect(names(putBack(choice, [typed, ...reviews(3, 9)]))).toEqual([
      ...['x3', 'x4', 'x5', 'x6', 'x7', 'x1', 'x2'],
      ...['x8', 'x9'],
    ]);
  });

  it('missed again, takes the typed question along again', () => {
    const [choice, typed] = pair('x1', 'x2');
    const steps = putBack(choice, [...reviews(3, 7), typed, review('x8')]);
    expect(names(steps)).toEqual(['x3', 'x4', 'x5', 'x6', 'x7', 'x1', 'x8', 'x2']);
    const [again, ...rest] = steps.slice(5);
    expect(names(putBack(again!, rest))).toEqual(['x8', 'x1', 'x2']);
  });

  it('near the end puts the typed question last', () => {
    // A first day: five choices, then five typed questions.
    const pairs = [1, 3, 5, 7, 9].map((n) => pair(`x${n}`, `x${n + 1}`));
    const [first, ...rest] = [...pairs.map((p) => p[0]), ...pairs.map((p) => p[1])];
    expect(names(putBack(first!, rest))).toEqual([
      ...['x3', 'x5', 'x7', 'x9', 'x4', 'x1', 'x6', 'x8', 'x10', 'x2'],
    ]);
    const [choice, typed] = pair('x1', 'x2');
    expect(names(putBack(choice, [...reviews(3, 4), typed]))).toEqual(['x3', 'x4', 'x1', 'x2']);
  });

  it('loses nothing, keeps the others in order and changes no input', () => {
    const cases = fc.record({ before: fc.nat(12), after: fc.nat(12), hasTyped: fc.boolean() });
    fc.assert(
      fc.property(cases, ({ before, after, hasTyped }) => {
        const [choice, typed] = pair('choice', 'typed');
        const others = reviews(1, before + after);
        const rest = [
          ...others.slice(0, before),
          ...(hasTyped ? [typed] : []),
          ...others.slice(before),
        ];
        const copy = [...rest];
        const steps = putBack(Object.freeze(choice), Object.freeze(rest));
        expect(rest).toEqual(copy);
        expect(choice.repeat).toBe(false);
        expect(steps.filter((s) => s.item !== choice.item)).toEqual(others);

        const at = names(steps).indexOf('choice');
        expect(at).toBe(Math.min(5, others.length));
        expect(steps).toHaveLength(rest.length + 1);
        if (hasTyped)
          expect(names(steps).indexOf('typed')).toBe(Math.min(at + 1 + before, rest.length));
      }),
    );
  });
});

describe('returns', () => {
  const step = (input: Step['input'], repeat: boolean): Step => ({ item: {}, input, repeat });

  it('a choice returns until it is right', () => {
    expect(returns(step('choice', false), false)).toBe(true);
    expect(returns(step('choice', true), false)).toBe(true);
  });

  it('a typed question returns once', () => {
    expect(returns(step('typed', false), false)).toBe(true);
    expect(returns(step('typed', true), false)).toBe(false);
  });

  it('nothing returns after a right answer', () => {
    for (const input of ['choice', 'typed'] as const)
      for (const repeat of [false, true]) expect(returns(step(input, repeat), true)).toBe(false);
  });
});
