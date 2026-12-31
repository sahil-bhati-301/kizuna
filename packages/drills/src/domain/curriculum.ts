import {
  componentsOfKanji,
  componentBySlug,
  relationsOf,
  type ReleaseIndex,
} from '@kizuna/content';
import { byText, oncePerIndex } from './exercises/content.js';

// The order of new kanji (§6.5): common ones first, the parts of a kanji before it, cut into small
// lessons. It depends only on the release; where a learner stands in it follows from their traces.

/**
 * From this score on, two kanji look so much alike that they are learnt apart (W10-1 Q2a). It takes
 * in the hand-picked pairs, which have 1; the scores of most others say only "one part in common".
 */
export const LOOK_ALIKE_SCORE = 0.9;
const MIN_LESSON = 5;
const MAX_LESSON = 8;
/** How many kanji ahead a lesson looks for related ones, so that rare ones do not come too early. */
const LOOK_AHEAD = 30;

/** Where a kanji stands in the track: "lesson 3, 2 of 6". All start at 1. */
export interface LessonPlace {
  readonly number: number;
  readonly position: number;
  readonly size: number;
}

export interface TrackKanji {
  readonly literal: string;
  readonly lesson: LessonPlace;
  /** The school kanji it is easily confused with, in track order. */
  readonly lookAlikes: readonly string[];
}

interface Shape {
  /** The other school kanji it is built from, at every depth. */
  readonly parts: ReadonlySet<string>;
  /** Itself and its largest parts, school kanji or not: what a lesson can be built around. */
  readonly themes: readonly string[];
}

function shapesOf(ix: ReleaseIndex, school: ReadonlySet<string>): ReadonlyMap<string, Shape> {
  return new Map(
    [...school].map((literal) => {
      const parts = new Set<string>();
      const themes = new Set<string>();
      for (const { componentSlug, depth } of componentsOfKanji(ix, literal)) {
        const part = componentBySlug(ix, componentSlug)?.kanjiLiteral ?? null;
        // In the source two kanji are listed as their own part.
        if (part === literal) continue;
        if (part !== null && school.has(part)) parts.add(part);
        if (depth === 1) themes.add(part ?? componentSlug);
      }
      return [literal, { parts, themes: [literal, ...[...themes].sort(byText)] }];
    }),
  );
}

/** The kanji in the order given, but each after its parts. Throws if the parts form a loop. */
function partsFirst(byUse: readonly string[], shapes: ReadonlyMap<string, Shape>): string[] {
  const ordered = new Set<string>();
  const rank = new Map(byUse.map((literal, i) => [literal, i]));
  const add = (literal: string, path: readonly string[]) => {
    if (ordered.has(literal)) return;
    const loop = path.indexOf(literal);
    if (loop >= 0)
      throw new Error(`the parts form a loop: ${[...path.slice(loop), literal].join(' → ')}`);
    const parts = [...shapes.get(literal)!.parts].sort((a, b) => rank.get(a)! - rank.get(b)!);
    for (const part of parts) add(part, [...path, literal]);
    ordered.add(literal);
  };
  for (const literal of byUse) add(literal, []);
  return [...ordered];
}

function lookAlikesOf(ix: ReleaseIndex, school: ReadonlySet<string>) {
  const pairs = new Map([...school].map((literal) => [literal, new Set<string>()]));
  for (const literal of school)
    for (const r of relationsOf(ix, 'kanji', literal, 'visual_similar')) {
      const { weight, fromType, fromId, toType, toId } = r;
      if (weight < LOOK_ALIKE_SCORE || fromId === toId) continue;
      if (fromType !== 'kanji' || toType !== 'kanji') continue;
      pairs.get(fromId)?.add(toId);
      pairs.get(toId)?.add(fromId);
    }
  return new Map(
    [...pairs].map(([literal, others]) => [literal, [...others].filter((o) => school.has(o))]),
  );
}

/**
 * Cuts the order into lessons. A lesson takes the next kanji and then those a little further on that
 * share its most frequent part; while it is too small it goes on with the next kanji. A look-alike
 * of a kanji in the lesson waits for a later one, even if the lesson then stays too small.
 */
function lessonsOf(
  order: readonly string[],
  shapes: ReadonlyMap<string, Shape>,
  lookAlikes: ReadonlyMap<string, readonly string[]>,
): string[][] {
  const left = [...order];
  const placed = new Set<string>();
  const lessons: string[][] = [];
  while (left.length > 0) {
    const lesson: string[] = [];
    const fits = (literal: string) =>
      [...shapes.get(literal)!.parts].every((part) => placed.has(part)) &&
      !lookAlikes.get(literal)!.some((other) => lesson.includes(other));
    const take = (literal: string) => {
      left.splice(left.indexOf(literal), 1);
      placed.add(literal);
      lesson.push(literal);
    };
    while (lesson.length < MIN_LESSON) {
      const next = left.find(fits);
      if (next === undefined) break;
      take(next);
      const ahead = left.slice(0, LOOK_AHEAD);
      let related: readonly string[] = [];
      for (const theme of shapes.get(next)!.themes) {
        const group = ahead.filter((literal) => shapes.get(literal)!.themes.includes(theme));
        if (group.length > related.length) related = group;
      }
      for (const literal of related) if (lesson.length < MAX_LESSON && fits(literal)) take(literal);
    }
    lessons.push(lesson);
  }
  return lessons;
}

/**
 * The default track of a release: every school kanji once, in the order to learn them. Pure, and
 * worked out once per index. Throws if the parts data has a loop.
 */
export const defaultTrack = oncePerIndex((ix): readonly TrackKanji[] => {
  const byUse = [...ix.kanjiByLiteral.values()]
    .filter((k) => k.isJoyo)
    .sort(
      (a, b) =>
        (a.freqRank ?? Number.MAX_VALUE) - (b.freqRank ?? Number.MAX_VALUE) ||
        (a.grade ?? Number.MAX_VALUE) - (b.grade ?? Number.MAX_VALUE) ||
        byText(a.literal, b.literal),
    )
    .map((k) => k.literal);
  const school = new Set(byUse);
  const shapes = shapesOf(ix, school);
  const lookAlikes = lookAlikesOf(ix, school);
  const lessons = lessonsOf(partsFirst(byUse, shapes), shapes, lookAlikes);
  const place = new Map(lessons.flat().map((literal, i) => [literal, i]));
  return lessons.flatMap((lesson, l) =>
    lesson.map((literal, i) => ({
      literal,
      lesson: { number: l + 1, position: i + 1, size: lesson.length },
      lookAlikes: lookAlikes.get(literal)!.sort((a, b) => place.get(a)! - place.get(b)!),
    })),
  );
});

/**
 * The new kanji that may start now, in the order given. One waits while a look-alike is known but
 * not yet Young, or comes before it here, so that a pair never starts together. The first of a pair
 * waits only for a kanji the learner has started, so nothing waits for ever.
 */
export function offerNew<T extends Pick<TrackKanji, 'literal' | 'lookAlikes'>>(
  unmet: readonly T[],
  notYetYoung: ReadonlySet<string>,
): T[] {
  const earlier = new Set<string>();
  return unmet.filter(({ literal, lookAlikes }) => {
    earlier.add(literal);
    return !lookAlikes.some((other) => notYetYoung.has(other) || earlier.has(other));
  });
}
