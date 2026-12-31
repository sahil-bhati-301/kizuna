import type { Trace } from '@kizuna/memory';
import { describe, expect, it } from 'vitest';
import { kanjiFacetsAtLesson, recognitionUnlocked, wordFacets } from './curriculum.js';

// W04-3 AC3: which facets come up for learning. Choosing the items of a day belongs to the app's
// planner (W09-4 AC1), and so do the words and when they unlock (W10-2 AC5): their rules are tested
// in packages/drills. Spec: memory §4.1 (facets; recognition unlocks at meaning Young).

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
