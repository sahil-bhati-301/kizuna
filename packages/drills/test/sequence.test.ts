// W09-2 AC 1-4: the order of a session. Small sessions are compared with every possible order, by
// the rules in the design pins; the other expected orders are worked out by hand.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sequence, type SequenceItem } from '../src/index.js';

type Exercise = SequenceItem['exercises'][number];
interface Entry extends Exercise {
  readonly item: SequenceItem;
}

const typed = (id: string, kind = 'E1 typed'): Exercise => ({ id, kind, input: 'typed' });
const choice = (id: string, kind = 'E1 choice'): Exercise => ({ id, kind, input: 'choice' });

/** A new kanji: its choice is `c<name>` and its typed exercise `t<name>`. */
const fresh = (name: string | number): SequenceItem => ({
  itemType: 'kanji',
  itemId: `new-${name}`,
  kanji: [],
  recall: null,
  exercises: [choice(`c${name}`), typed(`t${name}`)],
});
const manyFresh = (n: number) => Array.from({ length: n }, (_, i) => fresh(i + 1));
/** A review with one typed exercise, whose ID is the item's. */
const review = (
  itemId: string,
  recall: number,
  over: Partial<Pick<SequenceItem, 'itemType' | 'kanji'>> & { kind?: string } = {},
): SequenceItem => {
  const { kind, ...rest } = over;
  return {
    itemType: 'kanji',
    itemId,
    kanji: [],
    recall,
    exercises: [typed(itemId, kind)],
    ...rest,
  };
};
/** Reviews r1, r2, … from the highest recall down: 0.9, 0.89, … */
const reviews = (n: number) =>
  Array.from({ length: n }, (_, i) => review(`r${i + 1}`, 0.9 - i / 100));

const entriesOf = (items: readonly SequenceItem[]): Entry[] =>
  items.flatMap((item) => item.exercises.map((e) => ({ ...e, item })));
const idsOf = (items: readonly SequenceItem[]) => entriesOf(items).map((e) => e.id);

const holds = (word: SequenceItem, kanji: SequenceItem) =>
  word.itemType === 'word' && kanji.itemType === 'kanji' && word.kanji.includes(kanji.itemId);
const related = (a: SequenceItem, b: SequenceItem) =>
  (a.itemType === b.itemType && a.itemId === b.itemId) || holds(a, b) || holds(b, a);

/** The smallest number of others between two related exercises; Infinity without any. */
function smallestGap(items: readonly SequenceItem[], order: readonly string[]): number {
  const byId = new Map(entriesOf(items).map((e) => [e.id, e]));
  const inOrder = order.map((id) => byId.get(id)!);
  let gap = Infinity;
  inOrder.forEach((a, i) => {
    const next = inOrder.findIndex((b, j) => j > i && related(a.item, b.item));
    if (next > 0) gap = Math.min(gap, next - i - 1);
  });
  return gap;
}

function expectChoiceFirst(items: readonly SequenceItem[], order: readonly string[]) {
  for (const { exercises } of items) {
    const at = exercises.map((e) => order.indexOf(e.id));
    expect(at).toEqual([...at].sort((a, b) => a - b));
  }
}

/** Every order with the choices first and at least `gap` others between related exercises. */
function ordersWith(entries: readonly Entry[], gap: number): string[][] {
  const found: string[][] = [];
  const placed: Entry[] = [];
  const extend = () => {
    if (placed.length === entries.length) found.push(placed.map((e) => e.id));
    for (const e of entries) {
      if (placed.includes(e)) continue;
      const isEarly =
        e.input === 'typed' &&
        entries.some((c) => c.item === e.item && c.input === 'choice' && !placed.includes(c));
      const isNear = placed
        .slice(Math.max(0, placed.length - gap))
        .some((p) => related(p.item, e.item));
      if (isEarly || isNear) continue;
      placed.push(e);
      extend();
      placed.pop();
    }
  };
  extend();
  return found;
}

/** By trying every order: the best smallest gap (up to 5), and which review stands where. */
function bruteForce(items: readonly SequenceItem[]) {
  const entries = entriesOf(items);
  let gap = 5;
  let orders = ordersWith(entries, gap);
  while (orders.length === 0) orders = ordersWith(entries, --gap);

  const last = entries.length - 1;
  // `sort` is stable, so on a tie the one given first stays first.
  const byRecall = entries
    .filter((e) => e.item.recall !== null)
    .sort((a, b) => b.item.recall! - a.item.recall!);
  const places = new Map<number, string>();
  for (const place of [0, last, 1, last - 1]) {
    // In a very short session two of the places are the same one.
    if (place < 0 || place > last || places.has(place)) continue;
    const taken = new Set(places.values());
    const best = byRecall.find(
      (e) => !taken.has(e.id) && orders.some((order) => order[place] === e.id),
    );
    if (!best) continue;
    places.set(place, best.id);
    orders = orders.filter((order) => order[place] === best.id);
  }
  return { gap, places };
}
const easyPlaces = (items: readonly SequenceItem[], order: readonly string[]) =>
  [...bruteForce(items).places.keys()].map((place) => [place, order[place]]);

const KANJI = ['日', '一', '人', '年'];
/** Few kanji and words, so that many are related; few recalls, so that many are equal. */
const arbitraryItems = (maxItems: number) =>
  fc
    .array(
      fc.record({
        name: fc.oneof(
          fc.constantFrom(...KANJI).map((itemId) => ({ itemType: 'kanji' as const, itemId })),
          fc
            .constantFrom('w1', 'w2', 'w3')
            .map((itemId) => ({ itemType: 'word' as const, itemId })),
        ),
        recall: fc.constantFrom(null, 0.7, 0.5, 0.8, 0.9),
        hasChoice: fc.boolean(),
        facet: fc.constantFrom('E4', 'E5'),
      }),
      { maxLength: maxItems },
    )
    .map((list) => {
      const words: Record<string, string[]> = { w1: ['日'], w2: ['日', '一'], w3: ['人', '学'] };
      const seen = new Set<string>();
      return list.flatMap(({ name, recall, hasChoice, facet }, i): SequenceItem[] => {
        const type = name.itemType === 'kanji' ? 'E1' : facet;
        // A word may be there twice: its reading and its meaning.
        const key = `${name.itemId} ${type}`;
        if (seen.has(key)) return [];
        seen.add(key);
        const last = typed(`t${i}`, `${type} typed`);
        // Only a new item or one in Learning (0.7) has a choice, and a word reading never.
        const withChoice = hasChoice && type !== 'E4' && (recall === null || recall === 0.7);
        return [
          {
            ...name,
            kanji: words[name.itemId] ?? [],
            recall,
            exercises: withChoice ? [choice(`c${i}`, `${type} choice`), last] : [last],
          },
        ];
      });
    });
const seed = fc.integer({ min: 0, max: 0xffff_ffff });

describe('sequence: what is always kept (AC1, AC2)', () => {
  it('gives back every exercise once, a choice before its typed one, and changes nothing', () => {
    fc.assert(
      fc.property(arbitraryItems(20), seed, (items, s) => {
        const before = structuredClone(items);
        const order = sequence(items, s);
        expect([...order].sort()).toEqual(idsOf(items).sort());
        expectChoiceFirst(items, order);
        expect(items).toEqual(before);
        expect(sequence(before, s)).toEqual(order);
      }),
    );
  });

  it('nothing to order', () => {
    expect(sequence([], 1)).toEqual([]);
    expect(sequence([review('r1', 0.9)], 1)).toEqual(['r1']);
  });
});

describe('sequence: spacing (AC3)', () => {
  it('up to 7 exercises: the best gap and the easy places, against every possible order', () => {
    const small = arbitraryItems(7).map((items) => {
      let left = 7;
      return items.filter((i) => (left -= i.exercises.length) >= 0);
    });
    fc.assert(
      fc.property(small, seed, (items, s) => {
        const order = sequence(items, s);
        const best = bruteForce(items);
        expect(Math.min(5, smallestGap(items, order))).toBe(best.gap);
        expect(easyPlaces(items, order)).toEqual([...best.places]);
      }),
      { numRuns: 150 },
    );
  });

  // The choice of the last pair to start stands at most at place n - gap - 1, and all choices stand
  // before it or there. So with m pairs and k single ones the gap is at most m + k - 1, and all
  // choices, then the single ones, then all typed ones reach it.
  it('unrelated items of any number: 5 others between, or as many as there are', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        seed,
        (pairs, singles, s) => {
          const items = [...reviews(singles), ...manyFresh(pairs)];
          const order = sequence(items, s);
          expect(Math.min(5, smallestGap(items, order))).toBe(Math.min(5, pairs + singles - 1));
          expectChoiceFirst(items, order);
          // New items keep the order given.
          expect(order.filter((id) => id.startsWith('c'))).toEqual(
            manyFresh(pairs).map((i) => i.exercises[0]!.id),
          );
        },
      ),
    );
  });

  it('new items only: 1, 2 and 5 are too few for a gap of 5, and 12 are enough', () => {
    expect(sequence(manyFresh(1), 1)).toEqual(['c1', 't1']);
    // Gap 1, then gap 4: only these orders have it with the items in the order given.
    expect(sequence(manyFresh(2), 1)).toEqual(['c1', 'c2', 't1', 't2']);
    const five = ['c1', 'c2', 'c3', 'c4', 'c5', 't1', 't2', 't3', 't4', 't5'];
    expect(sequence(manyFresh(5), 1)).toEqual(five);
    const twelve = sequence(manyFresh(12), 1);
    expect(twelve).toHaveLength(24);
    expect(smallestGap(manyFresh(12), twelve)).toBeGreaterThanOrEqual(5);
    expect(twelve[0]).toBe('c1');
  });

  it('a normal mixed session has a gap of 5 everywhere', () => {
    const items: SequenceItem[] = [
      {
        ...review('海', 0.7),
        exercises: [choice('海 choice'), typed('海 typed')],
      },
      ...reviews(12),
      review('海外 reading', 0.85, { kind: 'E4 typed' }),
      review('海外 meaning', 0.8, { kind: 'E5 typed' }),
    ].map((i) =>
      i.itemId.startsWith('海外')
        ? { ...i, itemType: 'word' as const, itemId: '海外', kanji: ['海', '外'] }
        : i,
    );
    items.push(...manyFresh(3));
    for (let s = 0; s < 20; s++) {
      const order = sequence(items, s);
      expect([...order].sort()).toEqual(idsOf(items).sort());
      expect(smallestGap(items, order)).toBeGreaterThanOrEqual(5);
      expectChoiceFirst(items, order);
    }
  });

  const word = (itemId: string, recall: number, ...kanji: string[]) =>
    review(itemId, recall, { itemType: 'word', kanji, kind: 'E5 typed' });
  const others = (n: number) => Array.from({ length: n }, (_, i) => review(`o${i + 1}`, 0.5));

  it('a word is related to a kanji it contains', () => {
    // 海 first and 海外 last. 海上 is next by recall, but second would be right after 海: o1 stands
    // there, and 海上 second to last, five after 海. The two words may be neighbours.
    const items = [
      review('海', 0.9),
      word('海外', 0.8, '海', '外'),
      word('海上', 0.7, '海', '上'),
      ...others(5),
    ];
    const order = sequence(items, 1);
    expect([order[0], order[1], order[6], order[7]]).toEqual(['海', 'o1', '海上', '海外']);
    expect(smallestGap(items, order)).toBe(5);
  });

  it('two words with a common kanji are not related, and neither are two kanji of a word', () => {
    const words = [
      word('海外', 0.9, '海', '外'),
      word('海上', 0.8, '海', '上'),
      word('海水', 0.7, '海', '水'),
      ...others(4),
    ];
    const order = sequence(words, 1);
    expect([order[0], order[1], order[5], order[6]]).toEqual(['海外', '海水', 'o1', '海上']);
    // 海 first, 海外 last, 外 second: right after 海, and five before the word.
    const kanji = [
      review('海', 0.9),
      word('海外', 0.8, '海', '外'),
      review('外', 0.7),
      ...others(5),
    ];
    const second = sequence(kanji, 1);
    expect([second[0], second[1], second[6], second[7]]).toEqual(['海', '外', 'o1', '海外']);
  });
});

describe('sequence: easy start and good end (AC4)', () => {
  it.each([
    [0, ['c1', 't1']],
    [1, ['c1', 'r1', 't1']],
    [2, ['c1', 'r1', 'r2', 't1']],
    [3, ['c1', 'r1', 'r3', 'r2', 't1']],
  ])('one new item and %i reviews: the gap comes first', (n, expected) => {
    // Given from the lowest recall up, so the order given does not help.
    const items = [...reviews(n).reverse(), fresh(1)];
    expect(sequence(items, 1)).toEqual(expected);
  });

  it('one new item and 4 reviews: the card first, its typed question last', () => {
    const order = sequence([...reviews(4).reverse(), fresh(1)], 1);
    expect([order[0], order[1], order[4], order[5]]).toEqual(['c1', 'r1', 'r2', 't1']);
    expect(order.slice(2, 4).sort()).toEqual(['r3', 'r4']);
  });

  it.each([
    // First, second, second to last and last; the rest is for new items.
    [0, ['c1', 'c2', 't5', 't6']],
    [1, ['r1', 'c1', 't5', 't6']],
    [2, ['r1', 'c1', 't6', 'r2']],
    [3, ['r1', 'r3', 't6', 'r2']],
    [4, ['r1', 'r3', 'r4', 'r2']],
  ])('six new items leave room: %i reviews go first, last, second, second to last', (n, ends) => {
    const items = [...reviews(n).reverse(), ...manyFresh(6)];
    const order = sequence(items, 1);
    expect([order[0], order[1], order.at(-2), order.at(-1)]).toEqual(ends);
    expect(smallestGap(items, order)).toBe(5);
    expect([...order].sort()).toEqual(idsOf(items).sort());
  });

  it('on a tie the review given first goes first', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => review(id, 0.8));
    const order = sequence(items, 3);
    expect([order[0], order[5], order[1], order[4]]).toEqual(['a', 'b', 'c', 'd']);
  });

  it('new items only start with the choice of a new item', () => {
    for (let n = 1; n <= 15; n++) expect(sequence(manyFresh(n), n)[0]).toBe('c1');
  });
});

describe('sequence: the middle (AC4)', () => {
  it('spreads five new items over 45 reviews, each typed one soon after its gap', () => {
    for (let s = 0; s < 10; s++) {
      const order = sequence([...reviews(45), ...manyFresh(5)], s);
      const at = (id: string) => order.indexOf(id);
      const starts = [1, 2, 3, 4, 5].map((i) => at(`c${i}`));
      // 55 places for five items: about ten from one to the next.
      expect(starts[0]).toBeLessThanOrEqual(15);
      expect(starts[4]).toBeGreaterThanOrEqual(30);
      for (let i = 1; i < 5; i++) {
        expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(6);
        expect(starts[i]! - starts[i - 1]!).toBeLessThanOrEqual(15);
      }
      for (let i = 1; i <= 5; i++) {
        const between = at(`t${i}`) - at(`c${i}`) - 1;
        expect(between).toBeGreaterThanOrEqual(5);
        expect(between).toBeLessThanOrEqual(7);
      }
    }
  });

  it('a single new item among 20 reviews is typed after exactly five others', () => {
    for (let s = 0; s < 10; s++) {
      const order = sequence([...reviews(20), fresh(1)], s);
      expect(order.indexOf('t1') - order.indexOf('c1') - 1).toBe(5);
    }
  });

  it('two of one kind follow each other only when no other kind is left', () => {
    const KINDS = ['E1 typed', 'E4 typed', 'E5 typed'];
    const counts = fc.tuple(...KINDS.map(() => fc.integer({ min: 0, max: 12 })));
    fc.assert(
      fc.property(counts, seed, (numbers, s) => {
        // Not related, so nothing else stands in the way.
        const items = numbers.flatMap((n, k) =>
          Array.from({ length: n }, (_, i) =>
            review(`${k}-${i}`, 0.5 + ((i * 7 + k) % 40) / 100, { kind: KINDS[k]! }),
          ),
        );
        const kindOf = new Map(entriesOf(items).map((e) => [e.id, e.kind]));
        const kinds = sequence(items, s).map((id) => kindOf.get(id));
        // The two easy ones at each end are chosen by recall alone.
        for (let i = 2; i < kinds.length - 2; i++) {
          const left = new Set(kinds.slice(i, -2));
          if (left.size > 1) expect(kinds[i]).not.toBe(kinds[i - 1]);
        }
      }),
    );
  });

  it('the seed draws the order of the reviews, and the same seed gives the same order', () => {
    const items = [...reviews(12), ...manyFresh(2)];
    const orders = Array.from({ length: 10 }, (_, s) => sequence(items, s).join());
    expect(Array.from({ length: 10 }, (_, s) => sequence(items, s).join())).toEqual(orders);
    expect(new Set(orders).size).toBeGreaterThan(5);
  });
});

describe('sequence: time', () => {
  it('orders 200 items, many of them related, in under a second', () => {
    const items = [
      ...Array.from({ length: 60 }, (_, i) => review(`k${i}`, 0.5 + i / 200)),
      ...['E4 typed', 'E5 typed'].flatMap((kind) =>
        Array.from({ length: 60 }, (_, i): SequenceItem => ({
          ...review(`w${i}`, 0.6 + i / 300, { itemType: 'word', kanji: [`k${i}`, `k${i + 1}`] }),
          exercises: [typed(`w${i} ${kind}`, kind)],
        })),
      ),
      ...manyFresh(20),
    ];
    expect(items).toHaveLength(200);
    const start = performance.now();
    const order = sequence(items, 1);
    expect(performance.now() - start).toBeLessThan(1000);
    expect([...order].sort()).toEqual(idsOf(items).sort());
    expect(smallestGap(items, order)).toBeGreaterThanOrEqual(5);
  });
});
