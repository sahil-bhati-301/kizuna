import fc from 'fast-check';
import { createEmptyCard, fsrs, generatorParameters, Rating, type Card } from 'ts-fsrs';
import { ValidationError } from '@kizuna/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_RETENTION,
  FACET_FAMILIES,
  FAMILY_PARAMS,
  InvalidRetentionError,
  type FacetFamily,
} from './params.js';
import { nextInterval, retrievability, scheduleTyped, type FsrsMemory } from './schedule.js';
import type { Grade } from './grade.js';

// W04-1 AC3 and AC5, spec memory.md#41, #42, platform.md#86. Expected API:
//   params.ts
//     type FacetFamily = 'meaning' | 'context' | 'word_meaning' | 'reading_on' | 'reading_kun' | 'recognition'
//     FACET_FAMILIES: readonly FacetFamily[]
//     FAMILY_PARAMS: Readonly<Record<FacetFamily, { w: readonly number[] }>>   // Q2a: ts-fsrs defaults per family
//     DEFAULT_RETENTION = 0.9
//     class InvalidRetentionError extends ValidationError (kernel)
//   schedule.ts
//     interface FsrsMemory { stability; difficulty; lastReviewAt: Date; dueAt: Date; reps; lapses }
//     scheduleTyped(prev: FsrsMemory | null, grade: Grade, at: Date,
//                   opts: { family: FacetFamily; retention?: number }): FsrsMemory
//       prev = null means the first FSRS rating. Throws InvalidRetentionError unless 0.80 <= r <= 0.95.
//     retrievability(t: number, s: number, decay: number): number   // R(t) = (1 + f·t/S)^(−d)
//     nextInterval(s: number, r: number, decay: number): number      // t = (S/f)·(r^(−1/d) − 1)
//
// Q1a fuzz finding (checked in ts-fsrs 5.4.2 and 6.0.1 dist, 2026-12-02): with enable_fuzz the legacy
// fsrs() API seeds its PRNG (alea in 5.x, fnv1a+mulberry32 in 6.x) from
// `${review_time.getTime()}_${reps}_${difficulty * stability}`, i.e. only from its inputs; Date.now() is
// used only when no seed exists, which the default seed strategy never leaves. So fuzz is deterministic
// and stays ON here. Caveats: 6.x's new middleware API seeds from cardId, and generates cardId with
// Math.random() if absent, so the adapter must use the legacy API or pass a cardId. ts-fsrs 6.x declares
// engines node >= 24 (repo: node >= 22); 5.4.2 also ships FSRS-6 (21 weights, decay 0.1542), node >= 20.
// Short-term steps run in-session (§4.2/§4.3), so the reference uses enable_short_term = false.

const DAY = 86_400_000;
const T0 = new Date('2026-01-05T09:00:00.000Z');

function referenceScheduler(retention: number) {
  return fsrs(
    generatorParameters({
      request_retention: retention,
      enable_fuzz: true,
      enable_short_term: false,
      w: generatorParameters().w, // Q2a: FSRS default parameters for every family in v1
    }),
  );
}

const toRating = (g: Grade) => (g === 'good' ? Rating.Good : Rating.Again);

// Fixed 10-answer sequence: grade and gap in days since the previous answer (fractional on purpose).
const SEQUENCE: ReadonlyArray<{ grade: Grade; gapDays: number }> = [
  { grade: 'good', gapDays: 0 },
  { grade: 'good', gapDays: 1 },
  { grade: 'again', gapDays: 3.5 },
  { grade: 'good', gapDays: 1 },
  { grade: 'good', gapDays: 2 },
  { grade: 'good', gapDays: 6.25 },
  { grade: 'again', gapDays: 20 },
  { grade: 'again', gapDays: 1 },
  { grade: 'good', gapDays: 1 },
  { grade: 'good', gapDays: 4 },
];

function runAdapter(family: FacetFamily, retention: number) {
  let at = T0;
  let mem: FsrsMemory | null = null;
  const out: FsrsMemory[] = [];
  for (const { grade, gapDays } of SEQUENCE) {
    at = new Date(at.getTime() + gapDays * DAY);
    mem = scheduleTyped(mem, grade, at, { family, retention });
    out.push(mem);
  }
  return out;
}

function runReference(retention: number) {
  const f = referenceScheduler(retention);
  let at = T0;
  let card: Card = createEmptyCard(T0);
  const out: Card[] = [];
  for (const { grade, gapDays } of SEQUENCE) {
    at = new Date(at.getTime() + gapDays * DAY);
    card = f.next(card, at, toRating(grade)).card;
    out.push(card);
  }
  return out;
}

const view = (m: FsrsMemory) => ({
  stability: m.stability,
  difficulty: m.difficulty,
  lastReviewAt: m.lastReviewAt.toISOString(),
  dueAt: m.dueAt.toISOString(),
  reps: m.reps,
  lapses: m.lapses,
});

afterEach(() => vi.restoreAllMocks());

describe('facet families and parameters (Q2a)', () => {
  it('has the three launch families and the three flagged families', () => {
    expect([...FACET_FAMILIES].sort()).toEqual(
      ['context', 'meaning', 'reading_kun', 'reading_on', 'recognition', 'word_meaning'].sort(),
    );
  });

  it.each([
    'meaning',
    'context',
    'word_meaning',
    'reading_on',
    'reading_kun',
    'recognition',
  ] as const)(
    '%s holds its own entry equal to the ts-fsrs FSRS-6 defaults (21 weights)',
    (family) => {
      const w = FAMILY_PARAMS[family].w;
      expect(w).toHaveLength(21);
      expect([...w]).toEqual([...generatorParameters().w]);
    },
  );

  it('default desired retention is 0.90', () => {
    expect(DEFAULT_RETENTION).toBe(0.9);
  });
});

describe('desired retention range 0.80-0.95', () => {
  it.each([0.8, 0.85, 0.9, 0.95])('accepts r = %s', (r) => {
    expect(() =>
      scheduleTyped(null, 'good', T0, { family: 'meaning', retention: r }),
    ).not.toThrow();
  });

  it.each([0.7999, 0.9501, 0, 1, -0.9, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects r = %s with InvalidRetentionError (a kernel ValidationError)',
    (r) => {
      let caught: unknown;
      try {
        scheduleTyped(null, 'good', T0, { family: 'meaning', retention: r });
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(InvalidRetentionError);
      expect(caught).toBeInstanceOf(ValidationError);
    },
  );

  it('omitted retention behaves as r = 0.90', () => {
    const a = scheduleTyped(null, 'good', T0, { family: 'meaning' });
    const b = scheduleTyped(null, 'good', T0, { family: 'meaning', retention: 0.9 });
    expect(view(a)).toEqual(view(b));
  });
});

describe('golden: fixed 10-answer sequence equals ts-fsrs called directly', () => {
  for (const family of allFamilies()) {
    it(`${family} at r = 0.90`, async () => {
      const got = runAdapter(family, 0.9);
      const ref = runReference(0.9);
      got.forEach((m, i) => {
        const c = ref[i]!;
        expect(m.stability).toBe(c.stability);
        expect(m.difficulty).toBe(c.difficulty);
        expect(m.dueAt.getTime()).toBe(c.due.getTime());
        expect(m.lastReviewAt.getTime()).toBe(c.last_review!.getTime());
        expect(m.reps).toBe(c.reps);
        expect(m.lapses).toBe(c.lapses);
      });
      // Frozen copy for replay diffs (§8.6); written on the first green run under the pinned ts-fsrs.
      await expect(JSON.stringify(got.map(view), null, 2)).toMatchFileSnapshot(
        `./__golden__/schedule.${family}.r090.json`,
      );
    });
  }

  it.each([0.8, 0.95])('meaning at r = %s', (r) => {
    const got = runAdapter('meaning', r);
    const ref = runReference(r);
    expect(got.map((m) => [m.stability, m.difficulty, m.dueAt.getTime()])).toEqual(
      ref.map((c) => [c.stability, c.difficulty, c.due.getTime()]),
    );
  });
});

describe('retrievability formula (hand-computed, d = 0.5 so f = 19/81)', () => {
  it('R(2S) = (119/81)^(-1/2) = 9/sqrt(119)', () => {
    expect(retrievability(20, 10, 0.5)).toBeCloseTo(9 / Math.sqrt(119), 12);
  });

  it('R(0) = 1', () => {
    expect(retrievability(0, 10, 0.5)).toBe(1);
  });

  it('interval at r = 0.80 is S * 0.5625 * 81/19', () => {
    expect(nextInterval(10, 0.8, 0.5)).toBeCloseTo((10 * 0.5625 * 81) / 19, 9);
  });

  it('R(S) = 0.9 within 1e-9 for any S and FSRS-6 decay (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.001, max: 36500, noNaN: true }),
        fc.double({ min: 0.1, max: 0.8, noNaN: true }),
        (s, d) => {
          expect(Math.abs(retrievability(s, s, d) - 0.9)).toBeLessThanOrEqual(1e-9);
        },
      ),
    );
  });

  it('nextInterval(S, 0.9, d) = S and R(nextInterval(S, r, d)) = r (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 36500, noNaN: true }),
        fc.double({ min: 0.1, max: 0.8, noNaN: true }),
        fc.double({ min: 0.8, max: 0.95, noNaN: true }),
        (s, d, r) => {
          expect(nextInterval(s, 0.9, d)).toBeCloseTo(s, 6);
          expect(retrievability(nextInterval(s, r, d), s, d)).toBeCloseTo(r, 9);
        },
      ),
    );
  });
});

describe('scheduler invariants (property)', () => {
  const family = fc.constantFrom(...allFamilies());
  const retention = fc.double({ min: 0.8, max: 0.95, noNaN: true });
  const history = fc.array(
    fc.record({
      grade: fc.constantFrom<Grade>('again', 'good'),
      gapMs: fc.integer({ min: 0, max: 400 * DAY }),
    }),
    { minLength: 1, maxLength: 15 },
  );

  function replay(fam: FacetFamily, r: number, h: ReadonlyArray<{ grade: Grade; gapMs: number }>) {
    let at = T0;
    let mem: FsrsMemory | null = null;
    const states: FsrsMemory[] = [];
    for (const { grade, gapMs } of h) {
      at = new Date(at.getTime() + gapMs);
      mem = scheduleTyped(mem, grade, at, { family: fam, retention: r });
      states.push(mem);
    }
    return { at, mem: mem!, states };
  }

  it('S is never negative or NaN', () => {
    fc.assert(
      fc.property(family, retention, history, (fam, r, h) => {
        for (const m of replay(fam, r, h).states) {
          expect(Number.isFinite(m.stability)).toBe(true);
          expect(m.stability).toBeGreaterThanOrEqual(0);
        }
      }),
    );
  });

  it('same state and elapsed time: interval after Good >= interval after Again', () => {
    fc.assert(
      fc.property(
        family,
        retention,
        history,
        fc.integer({ min: 0, max: 400 * DAY }),
        (fam, r, h, gap) => {
          const { at, mem } = replay(fam, r, h);
          const when = new Date(at.getTime() + gap);
          const good = scheduleTyped(mem, 'good', when, { family: fam, retention: r });
          const again = scheduleTyped(mem, 'again', when, { family: fam, retention: r });
          expect(good.dueAt.getTime() - when.getTime()).toBeGreaterThanOrEqual(
            again.dueAt.getTime() - when.getTime(),
          );
        },
      ),
    );
  });

  it('same inputs give the same output, without Date.now or Math.random', () => {
    fc.assert(
      fc.property(family, retention, history, (fam, r, h) => {
        const first = replay(fam, r, h).states.map(view);
        const now = vi.spyOn(Date, 'now').mockImplementation(() => {
          throw new Error('Date.now called');
        });
        const rnd = vi.spyOn(Math, 'random').mockImplementation(() => {
          throw new Error('Math.random called');
        });
        try {
          expect(replay(fam, r, h).states.map(view)).toEqual(first);
        } finally {
          now.mockRestore();
          rnd.mockRestore();
        }
      }),
    );
  });

  it('does not mutate the previous state', () => {
    fc.assert(
      fc.property(family, history, fc.constantFrom<Grade>('again', 'good'), (fam, h, g) => {
        const { at, mem } = replay(fam, 0.9, h);
        const before = view(mem);
        scheduleTyped(mem, g, new Date(at.getTime() + DAY), { family: fam });
        expect(view(mem)).toEqual(before);
      }),
    );
  });
});

function allFamilies(): FacetFamily[] {
  return ['meaning', 'context', 'word_meaning', 'reading_on', 'reading_kun', 'recognition'];
}
