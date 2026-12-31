// W09-3 AC 1-3: what every plan keeps, for random learners. Each rule is worked out here again from
// the learner's traces, by the design pins of W09-1, W09-2 and W10-5, and not taken from the planner.
import { FAMILY_PARAMS, nextInterval, type Facet } from '@kizuna/memory';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_ITEMS,
  planSession,
  selectItems,
  sequence,
  type PlannedItem,
  type ReasonCode,
  type SequenceItem,
  type StudyItem,
  type Workload,
} from '../src/index.js';
import {
  ALL_FACETS,
  anyLearner,
  ASKED,
  release,
  type KnownTrace,
  type Learner,
} from './learners.js';
import {
  bruteForce,
  easyPlaces,
  expectChoiceFirst,
  idsOf,
  simpleGap,
  related,
  smallestGap,
} from './order-rules.js';

/** `DRILLS_PROPERTY_RUNS` sets another number, for a longer search. */
const RUNS = 150;

/** A plan as the rules see it, whichever way it was made. */
interface Plan {
  readonly items: readonly (StudyItem & {
    readonly reason: ReasonCode;
    readonly traceId: string | null;
    readonly inputs: readonly ('choice' | 'typed')[];
    /** Which card comes with it; absent where the planner makes none. */
    readonly card?: 'kanji' | 'word' | 'both' | null;
  })[];
  readonly order: readonly string[];
  readonly workload: Workload;
}
const cardOf = ({ lessonCard, wordCard }: PlannedItem) => {
  if (lessonCard && wordCard) return 'both';
  return lessonCard ? 'kanji' : wordCard ? 'word' : null;
};
interface Planner {
  readonly name: string;
  /** What it can ask for; it passes over other traces. */
  readonly facets: ReadonlySet<Facet>;
  readonly plan: (learner: Learner, seed: number) => Plan;
}

const TYPE = {
  meaning: 'E1',
  reading_on: 'E2',
  reading_kun: 'E2',
  recognition: 'E3',
  context: 'E4',
  word_meaning: 'E5',
} as const satisfies Record<Facet, string>;

/** The chance of a right answer that a plan counts with. */
const chance = (t: KnownTrace) => (t.state === 'learning' ? 0.7 : t.belief.recall);

/** The items as `sequence` gets them, with the exercise IDs x1, x2, … */
function toOrder({ traces }: Learner, items: Plan['items']): SequenceItem[] {
  let count = 0;
  return items.map((item) => ({
    itemType: item.itemType,
    itemId: item.itemId,
    kanji:
      item.itemType === 'word'
        ? release.wordKanjiByWord.get(Number(item.itemId))!.map((k) => k.kanjiLiteral)
        : [],
    recall: item.traceId === null ? null : chance(traces.find((t) => t.id === item.traceId)!),
    exercises: item.inputs.map((input) => ({
      id: `x${++count}`,
      kind: `${TYPE[item.facet]} ${input}`,
      input,
    })),
  }));
}

const PLANNERS: readonly Planner[] = [
  {
    name: 'planSession',
    facets: ASKED,
    plan: ({ traces, config, now }, seed) => {
      const { items, order, workload } = planSession({ traces }, release, config, now, seed);
      return {
        items: items.map((i) => ({
          ...i,
          inputs: i.exercises.map((e) => e.spec.input),
          card: cardOf(i),
        })),
        order: order!,
        workload: workload!,
      };
    },
  },
  {
    // The facets still switched off, and new words, which the app does not offer yet (W10-2).
    name: 'every facet',
    facets: ALL_FACETS,
    plan: (learner, seed) => {
      const { traces, fresh, config, now } = learner;
      const known = traces.map((t) => ({ ...t, recall: t.belief.recall }));
      const { items, workload } = selectItems({ known, fresh }, config, now);
      return { items, order: sequence(toOrder(learner, items), seed), workload };
    },
  },
];

const seed = fc.integer({ min: 0, max: 0xffff_ffff });

type Check = (learner: Learner, plan: Plan, planner: Planner, seed: number) => void;
const RULES: (readonly [name: string, check: Check])[] = [];
/** Making a plan is slow, so one plan for each learner is checked by all rules. */
const rule = (name: string, check: Check) => void RULES.push([name, check]);

const keyOf = (i: StudyItem) => `${i.itemType} ${i.itemId} ${i.facet}`;
const isNew = (i: Plan['items'][number]) => i.traceId === null;
const newIn = ({ items }: Plan) => items.filter(isNew);

const speedOf = ({ config }: Learner, facet: Facet, input: 'choice' | 'typed') =>
  config.speeds.find(
    (s) => s.exerciseType === TYPE[facet] && s.mode === (input === 'choice' ? 'mc' : 'typed'),
  )?.seconds ?? { choice: 4, typed: 7 }[input];
/** Seconds for one answer to each input, and for likely repeats. */
const costOf = (l: Learner, facet: Facet, inputs: readonly ('choice' | 'typed')[], p: number) =>
  inputs.reduce((sum, input) => sum + speedOf(l, facet, input), 0) * (2 - p);
/** Missed on three learning days in a row (W10-5); the learners count only what is due. */
const isTaughtAgain = (t: KnownTrace) => t.missedDays >= 3;
const inputsOf = (t: KnownTrace) =>
  (isTaughtAgain(t) || (t.state === 'learning' && t.step === 'mc')) && t.facet !== 'context'
    ? (['choice', 'typed'] as const)
    : (['typed'] as const);
/** One card for each kanji (20 s) and word (10 s) taught again, whatever the number of its items. */
const cardSeconds = (traces: readonly KnownTrace[]) => {
  const subjects = new Set(
    traces.filter(isTaughtAgain).map(({ itemType, itemId }) => `${itemType} ${itemId}`),
  );
  return [...subjects].reduce((sum, s) => sum + (s.startsWith('kanji') ? 20 : 10), 0);
};
/** Without its card. */
const reviewCost = (l: Learner, t: KnownTrace) => costOf(l, t.facet, inputsOf(t), chance(t));

const dueOf = ({ traces, now }: Learner, { facets }: Planner) =>
  traces.filter((t) => facets.has(t.facet) && t.reviewAt <= now);
/** Seconds a day. */
const capacityOf = (l: Learner) =>
  l.config.dailyGoalSeconds ?? 200 * speedOf(l, 'meaning', 'typed');
const isCatchUp = (l: Learner, planner: Planner) =>
  dueOf(l, planner).reduce((sum, t) => sum + reviewCost(l, t), cardSeconds(dueOf(l, planner))) >
  2 * capacityOf(l);
const reviewsIn = (l: Learner, { items }: Plan) =>
  items.flatMap((i) => l.traces.find((t) => t.id === i.traceId) ?? []);
/** What the planned items cost, and how much there is to fill. */
const spent = (l: Learner, plan: Plan) => {
  // A new word has one card of 10 s, whatever the number of its items; a met word has none.
  const carded = new Set(l.traces.filter((t) => t.itemType === 'word').map((t) => t.itemId));
  const newCard = ({ itemType, itemId }: StudyItem) => {
    if (itemType === 'kanji') return 20;
    if (carded.has(itemId)) return 0;
    carded.add(itemId);
    return 10;
  };
  const reviews = reviewsIn(l, plan);
  return (
    reviews.reduce((sum, t) => sum + reviewCost(l, t), cardSeconds(reviews)) +
    newIn(plan).reduce((sum, i) => sum + newCard(i) + costOf(l, i.facet, i.inputs, 0.7), 0)
  );
};
const timeOf = ({ config }: Learner) => 0.88 * (config.budgetSeconds ?? Infinity);
const ROUNDING = 1e-6;

/** Expected review seconds a day over the coming week (design pins of W09-1 and W10-5). */
function forecast(l: Learner, plan: Plan, planner: Planner): number {
  const { facets } = planner;
  const { retention, learningDay } = l.config;
  const weekOf = (facet: Facet) => {
    const typed = speedOf(l, facet, 'typed');
    const { w } = FAMILY_PARAMS[facet];
    const first = Math.ceil(nextInterval(w[2]!, retention, w[20]!));
    const graduated = (d: number): number =>
      d >= 7 ? 0 : typed * (2 - retention) + (1 - retention) * graduated(d + 1);
    const learning = (d: number): number => (d >= 7 ? 0 : 1.3 * typed + afterLearning(d));
    const afterLearning = (d: number) => 0.7 * graduated(d + first) + 0.3 * learning(d + 1);
    return { graduated, afterLearning };
  };
  const ofTrace = (t: KnownTrace): number => {
    let day = 0;
    while (day < 7 && t.reviewAt >= learningDay(l.now, day + 1)) day++;
    if (day === 7) return 0;
    const { graduated, afterLearning } = weekOf(t.facet);
    if (t.state === 'learning') return reviewCost(l, t) + afterLearning(day);
    return t.reviewAt <= l.now
      ? reviewCost(l, t) + (1 - t.belief.recall) * graduated(1)
      : graduated(day);
  };
  const reviews = l.traces.filter((t) => facets.has(t.facet)).map(ofTrace);
  const added = newIn(plan).map((i) => weekOf(i.facet).afterLearning(0));
  const cards = cardSeconds(dueOf(l, planner));
  return [...reviews, ...added].reduce((a, b) => a + b, cards) / 7;
}

// What a plan takes (AC 2).

rule('stays within the time and 200 items', (l, plan) => {
  expect(spent(l, plan)).toBeLessThanOrEqual(timeOf(l) + ROUNDING);
  expect(plan.items.length).toBeLessThanOrEqual(MAX_ITEMS);
});

rule('never has more new items than the daily limit leaves', (l, plan) => {
  const today = l.config.learningDay(l.now, 0);
  const started = l.traces.filter((t) => t.facet === 'meaning' && t.startedAt >= today).length;
  expect(newIn(plan).length).toBeLessThanOrEqual(Math.max(0, l.config.newPerDayMax - started));
});

rule('has new items only while the coming week has room', (l, plan, planner) => {
  const expected = forecast(l, plan, planner);
  const limit = 0.45 * capacityOf(l);
  expect(plan.workload.forecastSeconds).toBeCloseTo(expected, 6);
  expect(plan.workload.limitSeconds).toBeCloseTo(limit, 6);
  if (newIn(plan).length > 0) expect(expected).toBeLessThan(limit + ROUNDING);
});

rule('has no item twice, and as new only what is not known', (l, plan) => {
  const keys = plan.items.map(keyOf);
  expect(new Set(keys).size).toBe(keys.length);
  const known = new Set(l.traces.map(keyOf));
  for (const item of newIn(plan)) expect(known).not.toContain(keyOf(item));
});

rule(
  'has only what is due, and nothing whose schedule an answer changed today',
  (l, plan, planner) => {
    const today = l.config.learningDay(l.now, 0);
    const due = new Map(dueOf(l, planner).map((t) => [t.id, t]));
    for (const { traceId } of plan.items) {
      if (traceId === null) continue;
      const trace = due.get(traceId);
      expect(trace).toBeDefined();
      if (trace!.lastCounted) expect(trace!.lastCounted.getTime()).toBeLessThan(today.getTime());
    }
  },
);

rule('gives each item its reason: missed on three days in a row, it is taught again', (l, plan) => {
  const byId = new Map(l.traces.map((t) => [t.id, t]));
  for (const { traceId, itemType, reason } of plan.items) {
    if (traceId === null) {
      expect(reason).toBe(itemType === 'word' ? 'CONTEXT_UNLOCK' : 'NEW');
      continue;
    }
    const trace = byId.get(traceId)!;
    const isLate = l.now >= l.config.learningDay(trace.reviewAt, 2);
    expect(reason).toBe(isTaughtAgain(trace) ? 'RETEACH' : isLate ? 'OVERDUE' : 'DUE');
  }
});

rule(
  'asks a new item and one taught again as a choice first, a word reading only typed',
  (l, plan) => {
    for (const { traceId, facet, inputs } of plan.items) {
      const trace = l.traces.find((t) => t.id === traceId);
      const asNew = facet === 'context' ? ['typed'] : ['choice', 'typed'];
      expect(inputs).toEqual(trace ? inputsOf(trace) : asNew);
    }
  },
);

rule(
  'has one card for each kanji and word that is new or taught again, before its questions',
  (l, plan) => {
    if (plan.items.every((i) => i.card === undefined)) return;
    const met = new Set(l.traces.filter((t) => t.itemType === 'word').map((t) => t.itemId));
    const ids = idsOf(toOrder(l, plan.items));
    let at = 0;
    const firstPlace = new Map(
      plan.items.map((item) => {
        const own = ids.slice(at, (at += item.inputs.length));
        return [item, Math.min(...own.map((id) => plan.order.indexOf(id)))] as const;
      }),
    );
    /** The items that have a part in a card. */
    const taught = plan.items.filter(
      (i) => i.reason === 'RETEACH' || (isNew(i) && !(i.itemType === 'word' && met.has(i.itemId))),
    );
    for (const item of plan.items) {
      const sharing = taught.filter(
        (i) => i.itemType === item.itemType && i.itemId === item.itemId,
      );
      const isFirst =
        taught.includes(item) &&
        sharing.every((other) => firstPlace.get(other)! >= firstPlace.get(item)!);
      expect(item.card, keyOf(item)).toBe(isFirst ? item.itemType : null);
    }
  },
);

rule('has new items only after everything that is due', (l, plan, planner) => {
  const firstNew = plan.items.findIndex(isNew);
  if (firstNew < 0) return;
  expect(plan.items.slice(firstNew).every(isNew)).toBe(true);
  expect(firstNew).toBe(dueOf(l, planner).length);
});

rule('has no new items in catch-up', (l, plan, planner) => {
  const catchUp = isCatchUp(l, planner);
  expect(plan.workload.catchUp).toBe(catchUp);
  if (catchUp) expect(newIn(plan)).toEqual([]);
});

rule('leaves out Learning items only when it has nothing else', (l, plan, planner) => {
  const planned = new Set(plan.items.map((i) => i.traceId));
  const due = dueOf(l, planner);
  const isLeftOut = due.some((t) => t.state === 'learning' && !planned.has(t.id));
  if (isLeftOut)
    expect(due.filter((t) => t.state === 'graduated' && planned.has(t.id))).toEqual([]);
});

rule('takes the most urgent first, until the next one does not fit', (l, plan, planner) => {
  const catchUp = isCatchUp(l, planner);
  /** Learning by date, then the rest by recall; in catch-up what is nearly lost goes last. */
  const rank = (t: KnownTrace): [number, number] => {
    if (t.state === 'learning') return [0, t.reviewAt.getTime()];
    return [catchUp && t.belief.recall < 0.5 ? 2 : 1, t.belief.recall];
  };
  const inOrder = dueOf(l, planner).sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return x[0] - y[0] || x[1] - y[1] || (a.id < b.id ? -1 : 1);
  });
  const reviews = plan.items.filter((i) => !isNew(i)).map((i) => i.traceId);
  expect(reviews).toEqual(inOrder.slice(0, reviews.length).map((t) => t.id));
  const next = inOrder[reviews.length];
  if (next && reviews.length < MAX_ITEMS) {
    const planned = reviewsIn(l, plan);
    const card = cardSeconds([...planned, next]) - cardSeconds(planned);
    expect(spent(l, plan) + reviewCost(l, next) + card).toBeGreaterThan(timeOf(l) - ROUNDING);
  }
});

// The order of a plan (AC 2, rules of W09-2).

rule('shows every exercise once, a choice before its typed one', (l, plan) => {
  const items = toOrder(l, plan.items);
  expect([...plan.order].sort()).toEqual(idsOf(items).sort());
  expectChoiceFirst(items, plan.order);
});

rule('keeps related questions as far apart as a simple rule can', (l, plan) => {
  const items = toOrder(l, plan.items);
  expect(smallestGap(items, plan.order)).toBeGreaterThanOrEqual(simpleGap(items));
});

rule('a short one has the best gap and the easiest reviews at both ends', (l, plan, _, s) => {
  // The first few of the plan: trying every order takes too long for more.
  let left = 7;
  const items = toOrder(l, plan.items).filter((i) => (left -= i.exercises.length) >= 0);
  const order = items.length === plan.items.length ? plan.order : sequence(items, s);
  const best = bruteForce(items);
  expect(Math.min(5, smallestGap(items, order))).toBe(best.gap);
  expect(easyPlaces(items, order)).toEqual([...best.places]);
});

rule(
  'without related items: new ones in order and spread evenly, typed ones soon, kinds mixed',
  (l, plan, _, s) => {
    const items: SequenceItem[] = [];
    for (const item of toOrder(l, plan.items))
      if (!items.some((other) => related(other, item))) items.push(item);
    const order = sequence(items, s);
    if (smallestGap(items, order) < 5) return;

    const at = (item: SequenceItem) => item.exercises.map((e) => order.indexOf(e.id));
    const pairs = items.filter((i) => i.exercises.length === 2);
    const starts = pairs.filter((i) => i.recall === null).map((i) => at(i)[0]!);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    // New items start at even distances, give or take what waits already, with room at the end for the last typed exercise.
    if (starts.length === items.filter((i) => i.recall === null).length)
      starts.forEach((start, i) => {
        const even = ((i + 0.5) * (order.length - 5)) / starts.length;
        expect(Math.abs(start - even)).toBeLessThanOrEqual(7);
      });
    // The last two places go to the easiest reviews first. Elsewhere five others stand between, and
    // at most the typed exercises that wait already and the easy ones at the start.
    const isEnd = (place: number) => place >= order.length - 2;
    for (const [choice, typed] of pairs.map(at))
      if (!isEnd(typed!)) expect(typed! - choice! - 1).toBeLessThanOrEqual(12);

    // Choices and the exercises after them have places of their own, so this is about the others.
    const kinds = items
      .filter((i) => i.recall !== null && i.exercises.length === 1)
      .map((i) => ({ kind: i.exercises[0]!.kind, place: at(i)[0]! }))
      .filter(({ place }) => place >= 2 && !isEnd(place));
    const kindAt = new Map(items.flatMap((i) => i.exercises.map((e, k) => [at(i)[k], e.kind])));
    for (const { kind, place } of kinds)
      if (kindAt.get(place - 1) === kind)
        expect(kinds.filter((k) => k.place > place).every((k) => k.kind === kind)).toBe(true);
  },
);

// The same plan again (AC 3).

rule(
  'the same learner and seed give the same plan, in whatever order the traces come',
  (l, plan, planner, s) => {
    const copy = copyOf(l);
    expect(planner.plan({ ...copy, traces: [...copy.traces].reverse() }, s)).toEqual(plan);
  },
);

/** A copy that shares nothing but the learning day, which is a function. */
function copyOf({ config: { learningDay, ...config }, ...rest }: Learner): Learner {
  return { ...structuredClone(rest), config: { ...structuredClone(config), learningDay } };
}

describe('every rule, for random learners', () => {
  const { DRILLS_PROPERTY_SEED, DRILLS_PROPERTY_PATH } = process.env;
  const numRuns = Number(process.env.DRILLS_PROPERTY_RUNS ?? RUNS);
  /** About five times what the runs take. */
  const limitMs = 30_000 * Math.max(1, numRuns / RUNS);
  it.each(PLANNERS.map((p) => [p.name, p] as const))(
    '%s',
    { timeout: 4 * limitMs },
    async (_, planner) => {
      const keepsRules = fc.asyncProperty(anyLearner, seed, async (learner, s) => {
        // Vitest gives up on a worker that does not answer for 60 seconds.
        await new Promise((resolve) => setImmediate(resolve));
        const plan = planner.plan(learner, s);
        for (const [name, check] of RULES) {
          try {
            check(learner, plan, planner, s);
          } catch (error) {
            throw new Error(`Broken rule: ${name}\n${String(error)}`, { cause: error });
          }
        }
      });
      await fc.assert(keepsRules, {
        numRuns,
        // Making a failing learner smaller takes long; after this the smallest so far is shown. A very
        // slow machine tries fewer learners.
        interruptAfterTimeLimit: limitMs,
        ...(DRILLS_PROPERTY_SEED ? { seed: Number(DRILLS_PROPERTY_SEED) } : {}),
        ...(DRILLS_PROPERTY_PATH ? { path: DRILLS_PROPERTY_PATH } : {}),
        // On failure the message starts with the command that repeats it. The full path can be pages
        // long, and its first part already names the learner.
        reporter: (run) => {
          if (!run.failed) return;
          throw new Error(
            `Repeat with: DRILLS_PROPERTY_SEED=${run.seed} DRILLS_PROPERTY_PATH=${run.counterexamplePath?.split(':')[0] ?? ''} ` +
              `pnpm --filter @kizuna/drills exec vitest run test/planner.property.test.ts -t '${planner.name}'\n` +
              `${String(run.errorInstance)}\n` +
              // A learner can fill many pages.
              fc.stringify(run.counterexample).slice(0, 3000),
          );
        },
      });
    },
  );

  it('the learners cover what the rules are about', { timeout: 60_000 }, () => {
    const learners = fc.sample(anyLearner, { numRuns: 200, seed: 1 });
    const plans = learners.map((l) => [l, PLANNERS[1]!, PLANNERS[1]!.plan(l, 1)] as const);
    const count = (test: (l: Learner, p: Plan, planner: Planner) => boolean) =>
      plans.filter(([l, planner, p]) => test(l, p, planner)).length;
    const seenToday = (l: Learner) =>
      l.traces.some((t) => t.lastCounted && t.lastCounted >= l.config.learningDay(l.now, 0));
    expect(count(seenToday)).toBeGreaterThan(20);
    expect(count((_, p) => newIn(p).length > 0)).toBeGreaterThan(20);
    expect(count((_, p) => p.workload.catchUp)).toBeGreaterThan(2);
    expect(count((l, p, planner) => dueOf(l, planner).length > p.items.length)).toBeGreaterThan(2);
    for (const facet of ALL_FACETS)
      for (const step of ['mc', 'typed', 'graduated'] as const) {
        const isIn = (t: KnownTrace) =>
          t.facet === facet && (t.state === 'graduated' ? 'graduated' : t.step) === step;
        // A word reading is typed from the start.
        if (facet === 'context' && step === 'mc') continue;
        expect(
          count((l) => l.traces.some(isIn)),
          `${facet} ${step}`,
        ).toBeGreaterThan(20);
      }
    // Taught again (W10-5): each facet, in Learning and graduated, planned and left out.
    for (const facet of ALL_FACETS)
      for (const state of ['learning', 'graduated'] as const)
        expect(
          count((l, _, planner) =>
            dueOf(l, planner).some(
              (t) => t.facet === facet && t.state === state && isTaughtAgain(t),
            ),
          ),
          `${facet} ${state} taught again`,
        ).toBeGreaterThan(10);
    const again = (p: Plan) => p.items.filter((i) => i.reason === 'RETEACH');
    for (const facet of ALL_FACETS)
      expect(
        count((_, p) => again(p).some((i) => i.facet === facet)),
        `${facet} planned`,
      ).toBeGreaterThan(10);
    const sharesCard = (itemType: string) => (_: Learner, p: Plan) => {
      const ids = again(p).flatMap((i) => (i.itemType === itemType ? [i.itemId] : []));
      return new Set(ids).size < ids.length;
    };
    expect(count(sharesCard('word'))).toBeGreaterThan(10);
    expect(count(sharesCard('kanji'))).toBeGreaterThan(10);
    expect(count((_, p) => again(p).length > 0 && newIn(p).length > 0)).toBeGreaterThan(5);
    expect(count((_, p) => again(p).length > 0 && p.workload.catchUp)).toBeGreaterThan(1);
    // One day short of it.
    expect(count((l) => l.traces.some((t) => t.missedDays === 2))).toBeGreaterThan(20);
    const isLate = (l: Learner) =>
      l.traces.some((t) => t.reviewAt < l.config.learningDay(new Date(+l.now - 7 * 86_400_000), 0));
    expect(count(isLate)).toBeGreaterThan(20);
    // Full for the week, but not in catch-up: the brake alone stops new items.
    const isFull = ({ workload: w }: Plan) => !w.catchUp && w.forecastSeconds >= w.limitSeconds;
    expect(count((_, p) => isFull(p))).toBeGreaterThan(2);
    expect(count((_, p) => p.items.length === MAX_ITEMS)).toBeGreaterThan(0);
    expect(count((_, p) => p.items.some((i) => i.reason === 'CONTEXT_UNLOCK'))).toBeGreaterThan(20);
  });
});
