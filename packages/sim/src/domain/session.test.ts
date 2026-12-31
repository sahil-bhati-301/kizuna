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

describe('putBack: not next to a related question (W10-2 AC4)', () => {
  /** The questions of a list; M and T share an item, so T makes M a choice. */
  const questions = (list: string) => {
    const item = {};
    const all = [...`M${list}`].map((name): Named => {
      if (name === 'T') return { name, item, input: 'typed', repeat: false };
      const input = name === 'M' && list.includes('T') ? 'choice' : 'typed';
      return { name, item: name === 'M' ? item : {}, input, repeat: false };
    });
    return [all[0]!, all.slice(1)] as const;
  };
  const isMissed = (s: Named) => s.name === 'M' || s.name === 'T';
  const isRelated = (a: Named, b: Named) =>
    a.item === b.item || (isMissed(a) && b.name === 'R') || (isMissed(b) && a.name === 'R');

  it.each(RETURNS)('%s: %s', (_, waiting, after) => {
    const [missed, rest] = questions(waiting);
    const steps = putBack(missed, rest, isRelated);
    expect(names(steps).join('')).toBe(after);
    expect(steps.filter((s) => s.repeat).map((s) => s.name)).toEqual(['M']);
  });

  it('without a rule nothing is related', () => {
    const [missed, rest] = questions('ooooRRRoo');
    expect(names(putBack(missed, rest)).join('')).toBe('ooooRMRRoo');
  });

  it('is next to a related question only when every place is', () => {
    const list = fc.array(fc.constantFrom('o', 'o', 'R'), { maxLength: 14 });
    fc.assert(
      fc.property(list, (letters) => {
        const [missed, rest] = questions(letters.join(''));
        const steps = names(putBack(missed, rest, isRelated));
        const at = steps.indexOf('M');
        expect(steps.toSpliced(at, 1)).toEqual(letters);
        const isFree = (place: number) => letters[place - 1] !== 'R' && letters[place] !== 'R';
        const free = letters.map((_, i) => i + 1).filter(isFree);
        const usual = Math.min(5, letters.length);
        const best = free.find((place) => place >= usual) ?? free.at(-1) ?? usual;
        expect(at).toBe(best);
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
