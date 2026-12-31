// The rules for the order of a session (design pins of W09-2), worked out without `sequence`.
import { expect } from 'vitest';
import type { SequenceItem } from '../src/index.js';

type Exercise = SequenceItem['exercises'][number];
interface Entry extends Exercise {
  readonly item: SequenceItem;
}

export const entriesOf = (items: readonly SequenceItem[]): Entry[] =>
  items.flatMap((item) => item.exercises.map((e) => ({ ...e, item })));
export const idsOf = (items: readonly SequenceItem[]) => entriesOf(items).map((e) => e.id);

const holds = (word: SequenceItem, kanji: SequenceItem) =>
  word.itemType === 'word' && kanji.itemType === 'kanji' && word.kanji.includes(kanji.itemId);
export const related = (a: SequenceItem, b: SequenceItem) =>
  (a.itemType === b.itemType && a.itemId === b.itemId) || holds(a, b) || holds(b, a);

/** The smallest number of others between two related exercises; Infinity without any. */
export function smallestGap(items: readonly SequenceItem[], order: readonly string[]): number {
  const byId = new Map(entriesOf(items).map((e) => [e.id, e]));
  const inOrder = order.map((id) => byId.get(id)!);
  let gap = Infinity;
  inOrder.forEach((a, i) => {
    const next = inOrder.findIndex((b, j) => j > i && related(a.item, b.item));
    if (next > 0) gap = Math.min(gap, next - i - 1);
  });
  return gap;
}

export function expectChoiceFirst(items: readonly SequenceItem[], order: readonly string[]) {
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
export function bruteForce(items: readonly SequenceItem[]) {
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
export const easyPlaces = (items: readonly SequenceItem[], order: readonly string[]) =>
  [...bruteForce(items).places.keys()].map((place) => [place, order[place]]);

/**
 * A gap that a simple rule reaches: at each place the exercise with the most related ones left. The
 * best gap is this one or a larger one.
 */
export function simpleGap(items: readonly SequenceItem[]): number {
  const entries = entriesOf(items);
  for (let gap = 5; gap > 0; gap--) {
    const placed: Entry[] = [];
    while (placed.length < entries.length) {
      const waiting = entries.filter((e) => !placed.includes(e));
      const near = placed.slice(-gap);
      const weight = (e: Entry) => waiting.filter((w) => related(w.item, e.item)).length;
      const [next] = waiting
        .filter(
          (e) =>
            !near.some((n) => related(n.item, e.item)) &&
            !waiting.some((w) => w.item === e.item && w.input === 'choice' && w !== e),
        )
        .sort((a, b) => weight(b) - weight(a));
      if (!next) break;
      placed.push(next);
    }
    if (placed.length === entries.length) return gap;
  }
  return 0;
}
