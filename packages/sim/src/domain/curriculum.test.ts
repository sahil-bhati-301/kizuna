import type { Trace } from '@kizuna/memory';
import { describe, expect, it } from 'vitest';
import { kanjiFacetsAtLesson, recognitionUnlocked, unlockWords, wordFacets } from './curriculum.js';

// W04-3 AC3: which facets and words come up for learning. Choosing the items of a day belongs to
// the app's planner (W09-4 AC1). Spec: drills §6.5 (vocabulary unlock), memory §4.1 (facets;
// recognition unlocks at meaning Young).

describe('unlockWords (drills §6.5, memory §4.1: all kanji meaning S ≥ 3 d)', () => {
  const reading = (id: string, words: number[]) => ({
    id,
    kind: 'on' as const,
    kana: 'x',
    isPrimaryOfKind: true,
    words,
  });
  const curriculum = {
    kanji: [
      {
        literal: 'A',
        order: 1,
        hasCoreOn: true,
        hasCoreKun: false,
        coreReadings: [reading('A:on:a', [1, 2, 3])],
      },
      {
        literal: 'B',
        order: 2,
        hasCoreOn: true,
        hasCoreKun: false,
        coreReadings: [reading('B:on:b', [2])],
      },
      {
        literal: 'C',
        order: 3,
        hasCoreOn: true,
        hasCoreKun: false,
        coreReadings: [reading('C:on:c', [3, 4])],
      },
    ],
    words: [
      { id: 1, kanji: ['A'], readings: ['A:on:a'] },
      { id: 2, kanji: ['A', 'B'], readings: ['A:on:a', 'B:on:b'] },
      { id: 3, kanji: ['A', 'C'], readings: ['A:on:a', 'C:on:c'] },
      { id: 4, kanji: ['C'], readings: ['C:on:c'] },
      // Not listed under any core reading: never unlocked.
      { id: 5, kanji: ['A'], readings: [null] },
    ],
  };

  it('unlocks words whose kanji all have meaning S ≥ 3 days', () => {
    const s = new Map([
      ['A', 3],
      ['B', 2.9],
      ['C', 10],
    ]);
    expect([...unlockWords(curriculum, s, new Set())].sort()).toEqual([1, 3, 4]);
  });

  it('skips words already unlocked and kanji not yet learned', () => {
    const s = new Map([['A', 4]]);
    expect([...unlockWords(curriculum, s, new Set([1]))]).toEqual([]);
    expect([...unlockWords(curriculum, s, new Set())]).toEqual([1]);
  });

  it('unlocks a word once its last kanji reaches 3 days', () => {
    const s = new Map([
      ['A', 5],
      ['B', 3],
    ]);
    expect([...unlockWords(curriculum, s, new Set([1]))].sort()).toEqual([2]);
  });
});

describe('facet set (AC3, memory §4.1)', () => {
  const LAUNCH = ['meaning', 'context', 'word_meaning'] as const;
  const ALL = [
    'meaning',
    'context',
    'word_meaning',
    'reading_on',
    'reading_kun',
    'recognition',
  ] as const;

  it('creates only a meaning trace at a kanji lesson under the launch set', () => {
    expect(kanjiFacetsAtLesson(LAUNCH, { hasCoreOn: true, hasCoreKun: true })).toEqual(['meaning']);
  });

  it('adds reading facets when switched on and the kanji has that core reading', () => {
    expect([...kanjiFacetsAtLesson(ALL, { hasCoreOn: true, hasCoreKun: true })].sort()).toEqual([
      'meaning',
      'reading_kun',
      'reading_on',
    ]);
    expect([...kanjiFacetsAtLesson(ALL, { hasCoreOn: true, hasCoreKun: false })].sort()).toEqual([
      'meaning',
      'reading_on',
    ]);
    expect([...kanjiFacetsAtLesson(ALL, { hasCoreOn: false, hasCoreKun: true })].sort()).toEqual([
      'meaning',
      'reading_kun',
    ]);
  });

  it('never creates recognition at the lesson (it unlocks at meaning Young)', () => {
    expect(
      kanjiFacetsAtLesson(['meaning', 'recognition'], { hasCoreOn: false, hasCoreKun: false }),
    ).toEqual(['meaning']);
  });

  it('gives words context and word_meaning traces under the launch set', () => {
    expect([...wordFacets(LAUNCH)].sort()).toEqual(['context', 'word_meaning']);
    expect([...wordFacets(ALL)].sort()).toEqual(['context', 'word_meaning']);
    expect(wordFacets(['meaning'])).toEqual([]);
  });

  const at = new Date('2026-03-01T09:00:00.000Z');
  const withStability = (stability: number): Trace => ({
    state: 'graduated',
    step: 'typed',
    memory: { stability, difficulty: 5, lastReviewAt: at, dueAt: at, reps: 1, lapses: 0 },
    dueAt: at,
  });

  it('unlocks recognition when meaning reaches Young (S ≥ 1 day) and not before', () => {
    expect(recognitionUnlocked(null)).toBe(false);
    expect(recognitionUnlocked({ state: 'learning', step: 'mc', memory: null, dueAt: at })).toBe(
      false,
    );
    expect(recognitionUnlocked(withStability(0.99))).toBe(false);
    expect(recognitionUnlocked(withStability(1))).toBe(true);
    expect(recognitionUnlocked(withStability(40))).toBe(true);
  });
});
