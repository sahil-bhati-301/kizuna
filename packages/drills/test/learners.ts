// W09-3: learners for the planner tests. Every trace comes from a history of answers, run through
// the rules of `memory`, so its state always fits its dates. Some answers come earlier than the app
// would ask for them; that only widens the search. The words are those of the curriculum (W10-2).
import {
  addEvidence,
  applyAnswer,
  FACET_FAMILIES,
  MAX_RETENTION,
  MIN_RETENTION,
  recallBelief,
  reviewAt,
  startTrace,
  traceStage,
  type AnswerSpeed,
  type Evidence,
  type Facet,
  type Grade,
  type SnapshotTrace,
} from '@kizuna/memory';
import fc from 'fast-check';
import type { PlannerConfig, StudyItem } from '../src/index.js';
import { wordsByRule } from './curriculum-rules.js';
import { fixtureRows, indexOf } from './fixture.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const rows = fixtureRows();
export const release = indexOf(rows);

/** Every word that a learner of this release can unlock, the most frequent first. */
export const WORDS = wordsByRule(rows);
/** Kanji of the first two school years, and the curriculum words written with only those. */
const KANJI = rows.kanji
  .filter((k) => k.grade !== null && k.grade <= 2)
  .sort((a, b) => a.grade! - b.grade! || (a.freqRank ?? Infinity) - (b.freqRank ?? Infinity))
  .map((k) => k.literal);
const placeOf = new Map(KANJI.map((literal, i) => [literal, i]));
/** Words by the kanji that is learnt last. */
const wordsAt = new Map<number, string[]>();
for (const { itemId, kanji } of WORDS) {
  const last = Math.max(...kanji.map((k) => placeOf.get(k) ?? Infinity));
  if (Number.isFinite(last)) wordsAt.set(last, [...(wordsAt.get(last) ?? []), itemId]);
}
/** Everything a learner can know, each word next to a kanji it contains. */
const SUBJECTS: readonly StudyItem[] = KANJI.flatMap((literal, i): StudyItem[] => [
  ...(['meaning', 'reading_on', 'reading_kun', 'recognition'] as const).map((facet) => ({
    itemType: 'kanji' as const,
    itemId: literal,
    facet,
  })),
  ...(wordsAt.get(i) ?? []).flatMap((id) =>
    (['context', 'word_meaning'] as const).map((facet) => ({
      itemType: 'word' as const,
      itemId: id,
      facet,
    })),
  ),
]);

/** All that can be known about one kanji or word; the meaning of a kanji comes first. */
const ITEMS_OF = new Map<string, StudyItem[]>();
for (const item of SUBJECTS)
  ITEMS_OF.set(item.itemId, [...(ITEMS_OF.get(item.itemId) ?? []), item]);

interface PastAnswer {
  readonly at: Date;
  readonly mode: 'mc' | 'typed';
  readonly grade: Grade;
  /** The question came back in the same session. */
  readonly repeat?: boolean;
}
type Days = Pick<PlannerConfig, 'learningDay'> & { readonly retention: number };

export interface KnownTrace extends SnapshotTrace {
  /** The last typed answer that changed the schedule. */
  readonly lastCounted: Date | null;
  /**
   * On how many learning days in a row the first answer that counts was wrong; 0 for a trace that is
   * not due. No card came in between, so all answers matter (W10-5).
   */
  readonly missedDays: number;
}

export interface Learner {
  readonly now: Date;
  readonly config: PlannerConfig;
  readonly traces: readonly KnownTrace[];
  /**
   * New items for a planner that offers more than the app: of each kanji or word everything that is
   * not known, in any order. The kanji are all without a known meaning.
   */
  readonly fresh: readonly StudyItem[];
}

/** What `getSnapshot` would return for these answers, the oldest first. */
function traceOf(
  id: string,
  subject: StudyItem,
  answers: readonly PastAnswer[],
  now: Date,
  { learningDay, retention }: Days,
): KnownTrace {
  const { facet } = subject;
  const startedAt = answers[0]!.at;
  let trace = startTrace(startedAt, { learningDay });
  let evidence: Evidence = { nEff: 0, nEffAt: null };
  let lastCounted: Date | null = null;
  /** The last day with a counting answer, the time of its first one, and the days missed in a row. */
  let [countedDay, firstOfDay, missedInRow] = [NaN, NaN, 0];
  for (const { at, mode, grade, repeat } of answers) {
    // A repeat follows an answer of the same session, and is practice once the item had graduated.
    const sameDay = lastCounted !== null && lastCounted >= learningDay(at, 0);
    const practice = repeat === true && sameDay && trace.state === 'graduated';
    const answer = { at, mode, grade, practice };
    const outcome = applyAnswer(trace, answer, { family: facet, retention, learningDay });
    trace = outcome.trace;
    if (outcome.countsForScheduling) {
      lastCounted = at;
      const today = learningDay(at, 0).getTime();
      if (today !== countedDay) {
        [countedDay, firstOfDay] = [today, at.getTime()];
        missedInRow = grade === 'again' ? missedInRow + 1 : 0;
      } else if (grade === 'good' && at.getTime() === firstOfDay) missedInRow = 0;
    }
    evidence = addEvidence(evidence, answer);
  }
  const { stability = null, lastReviewAt = null } = trace.memory ?? {};
  const dueFrom = reviewAt(trace, facet, retention, learningDay);
  return {
    ...subject,
    id,
    source: 'lesson',
    stage: traceStage(trace),
    state: trace.state,
    step: trace.step,
    startedAt,
    dueAt: trace.dueAt,
    reviewAt: dueFrom,
    missedDays: dueFrom <= now ? missedInRow : 0,
    stability,
    belief: recallBelief({ ...evidence, facet, stability, lastReviewAt, priorP: null }, now),
    lastCounted,
  };
}

/** Learning days from `startHour` on; the clocks change by `shift` hours after day `changeDay`. */
function learningDays(startHour: number, changeDay: number, shift: number) {
  const start = (day: number) => day * DAY + (startHour + (day > changeDay ? shift : 0)) * HOUR;
  return (from: Date, n: number): Date => {
    let day = Math.floor((from.getTime() - startHour * HOUR) / DAY) - 1;
    while (start(day + 1) <= from.getTime()) day++;
    return new Date(start(day + n));
  };
}

const TODAY = Date.UTC(2026, 11, 31) / DAY;
const EXERCISE_TYPES = ['E1', 'E2', 'E3', 'E4', 'E5'];

const days = fc
  .record({
    startHour: fc.integer({ min: 0, max: 23 }),
    changeDay: fc.integer({ min: TODAY - 3, max: TODAY + 8 }),
    shift: fc.constantFrom(0, 0, 1, -1),
    /** Since the start of the day; its two ends more often than the rest. */
    time: fc.oneof(
      fc.constantFrom(0, 1, DAY - 1),
      fc.integer({ min: 0, max: DAY - 1 }),
      fc.integer({ min: 0, max: DAY - 1 }),
    ),
  })
  .map(({ startHour, changeDay, shift, time }) => {
    const learningDay = learningDays(startHour, changeDay, shift);
    const noon = new Date((TODAY + 0.5) * DAY + startHour * HOUR);
    const [start, end] = [learningDay(noon, 0).getTime(), learningDay(noon, 1).getTime()];
    return { learningDay, now: new Date(Math.min(start + time, end - 1)) };
  });

/** How long before now: today, this week, or up to a year. */
const age = fc.oneof(
  fc.integer({ min: 0, max: DAY }),
  fc.integer({ min: 0, max: 8 * DAY }),
  fc.integer({ min: 0, max: 60 * DAY }),
  fc.integer({ min: 0, max: 365 * DAY }),
);
const pastAnswer = fc.record({
  age,
  mode: fc.constantFrom<PastAnswer['mode']>('typed', 'typed', 'mc'),
  grade: fc.constantFrom<Grade>('good', 'good', 'good', 'again'),
  repeat: fc.boolean(),
});
/**
 * A stuck item: perhaps right once, then missed on two to five days in a row (W10-5). Two is one too
 * few to be taught again.
 */
const stuckAnswers = fc
  .record({
    /** Days since the last miss: mostly enough to be due again. */
    last: fc.integer({ min: 0, max: 6 }),
    misses: fc.constantFrom(2, 3, 3, 4, 5),
    rightBefore: fc.boolean(),
    /** Days between two misses. */
    every: fc.integer({ min: 1, max: 4 }),
    time: fc.integer({ min: 0, max: DAY }),
    repeats: fc.boolean(),
  })
  .map(({ last, misses, rightBefore, every, time, repeats }) => {
    const at = (n: number) => (last + n * every) * DAY + time;
    return [
      ...(rightBefore ? [{ age: at(misses), mode: 'typed', grade: 'good', repeat: false }] : []),
      ...Array.from({ length: misses }, (_, n) => [
        { age: at(n), mode: 'typed', grade: 'again', repeat: false },
        // Right the second time, a minute later.
        ...(repeats
          ? [{ age: Math.max(0, at(n) - 60_000), mode: 'typed', grade: 'good', repeat: true }]
          : []),
      ]).flat(),
    ] as (Omit<PastAnswer, 'at'> & { age: number })[];
  });
/** Often one of the first few, so that words meet their own kanji. */
const subjectIndex = fc.oneof(
  fc.nat({ max: 60 }),
  fc.nat({ max: 300 }),
  fc.nat({ max: SUBJECTS.length - 1 }),
);
const past = (minLength: number, maxLength: number) =>
  fc.uniqueArray(
    fc.record({
      subject: subjectIndex,
      idRank: fc.nat({ max: 0xffff }),
      answers: fc.oneof(
        { arbitrary: fc.array(pastAnswer, { minLength: 1, maxLength: 5 }), weight: 7 },
        { arbitrary: stuckAnswers, weight: 1 },
      ),
      /** The next facet of the same kanji or word went the same way, so they can share a card. */
      together: fc.constantFrom(false, false, true),
    }),
    // By default fast-check would keep the lists short.
    { selector: (p) => p.subject, minLength, maxLength, size: 'max' },
  );

const GOALS = [300, 600, 1200, null];
const settings = fc
  .record({
    dailyGoalSeconds: fc.constantFrom(...GOALS),
    /** Now and then a session of another length than the goal, often a very short one. */
    otherBudget: fc.option(fc.oneof(fc.constantFrom(1, 2), fc.integer({ min: 1, max: 120 })), {
      freq: 2,
    }),
    newPerDayMax: fc.oneof(fc.constant(5), fc.integer({ min: 0, max: 50 })),
    retention: fc.double({ min: MIN_RETENTION, max: MAX_RETENTION, noNaN: true }),
    speeds: fc.uniqueArray(
      fc.record({
        exerciseType: fc.constantFrom(...EXERCISE_TYPES),
        mode: fc.constantFrom<AnswerSpeed['mode']>('typed', 'mc'),
        seconds: fc.double({ min: 0.5, max: 60, noNaN: true }),
      }),
      { selector: (s) => `${s.exerciseType} ${s.mode}`, maxLength: 6 },
    ),
  })
  .map(({ otherBudget, ...rest }) => ({
    ...rest,
    budgetSeconds: otherBudget === null ? rest.dailyGoalSeconds : otherBudget * 60,
  }));

/** Any learner the app can have, from the first day to a year of work left undone. */
export const anyLearner: fc.Arbitrary<Learner> = fc
  .record({
    days,
    settings,
    past: fc.oneof(past(0, 8), past(0, 60), past(100, 500)),
    /** A break since the last answer. */
    away: fc.oneof(fc.constant(0), fc.constant(0), fc.integer({ min: 0, max: 60 * DAY })),
    fresh: fc.uniqueArray(subjectIndex, { maxLength: 40, size: 'max' }),
    /** Whether the items of one kanji or word stand next to each other in `fresh`. */
    apart: fc.boolean(),
  })
  .map(({ days: { now, learningDay }, settings: chosen, past: separate, away, fresh, apart }) => {
    const taken = new Set(separate.map((p) => p.subject));
    const list = separate.flatMap((p) => {
      const next = { ...p, subject: p.subject + 1 };
      const isFree = !taken.has(next.subject);
      const isSameItem = SUBJECTS[next.subject]?.itemId === SUBJECTS[p.subject]!.itemId;
      return p.together && isFree && isSameItem ? [p, next] : [p];
    });
    const config = { ...chosen, learningDay };
    const traces = list.map(({ subject, idRank, answers }, i) => {
      const item = SUBJECTS[subject]!;
      const inOrder = [...answers]
        .sort((a, b) => b.age - a.age)
        .map(({ age: before, mode, ...a }): PastAnswer => ({
          ...a,
          // A word reading has no choice.
          mode: item.facet === 'context' ? 'typed' : mode,
          at: new Date(now.getTime() - away - before),
        }));
      return traceOf(`${idRank.toString(16).padStart(4, '0')}-${i}`, item, inOrder, now, config);
    });
    const known = new Set(list.map((p) => SUBJECTS[p.subject]!));
    const offered = [...new Set(fresh.map((i) => SUBJECTS[i]!.itemId))]
      .map((itemId) => (ITEMS_OF.get(itemId) ?? []).filter((item) => !known.has(item)))
      .filter((items) => items[0]?.itemType === 'word' || items[0]?.facet === 'meaning');
    return {
      now,
      config,
      traces,
      fresh: apart
        ? [0, 1, 2, 3].flatMap((n) => offered.flatMap((items) => items[n] ?? []))
        : offered.flat(),
    };
  });

/** The facets that `planSession` can ask for today. */
export const ASKED: ReadonlySet<Facet> = new Set(['meaning', 'context', 'word_meaning']);
export const ALL_FACETS: ReadonlySet<Facet> = new Set(FACET_FAMILIES);

// The six named learners of the golden plans.

const NOW = new Date('2026-12-31T19:00:00.000Z');
const NORMAL: PlannerConfig = {
  budgetSeconds: 600,
  dailyGoalSeconds: 600,
  newPerDayMax: 5,
  learningDay: learningDays(4, 0, 0),
  speeds: [],
  retention: 0.9,
};
/** The first exercise is right as a choice; then one typed answer for each day given. */
const seen = (daysAgo: readonly number[], missed: readonly number[] = []) => {
  const at = (d: number) => new Date(NOW.getTime() - d * DAY);
  return [
    { at: at(daysAgo[0]!), mode: 'mc', grade: 'good' } as const,
    ...daysAgo.map((d) => ({
      at: at(d),
      mode: 'typed' as const,
      grade: missed.includes(d) ? ('again' as const) : ('good' as const),
    })),
  ];
};
const learnerWith = (
  list: readonly (readonly [StudyItem, readonly PastAnswer[]])[],
  over: Partial<PlannerConfig> = {},
): Learner => {
  const config = { ...NORMAL, ...over };
  const traces = list.map(([subject, answers], i) =>
    traceOf(`t${String(i).padStart(3, '0')}`, subject, answers, NOW, config),
  );
  return { now: NOW, config, traces, fresh: [] };
};
const meaningOf = (itemId: string): StudyItem => ({ itemType: 'kanji', itemId, facet: 'meaning' });
const kanjiFrom = (from: number, to: number) => KANJI.slice(from, to).map(meaningOf);
/** One new group of `size` a day; each kanji is reviewed after 3, 10 and 30 days, up to `until`. */
const steadyWork = (count: number, size: number, until: number) =>
  kanjiFrom(0, count).map((item, i) => {
    const first = until + Math.floor((count - 1 - i) / size);
    const reviews = [0, 3, 10, 30].map((d) => first - d).filter((d) => d >= until);
    return [item, seen(reviews, i % 7 === 3 ? reviews.slice(-1) : [])] as const;
  });

export const NAMED_LEARNERS: Readonly<Record<string, Learner>> = {
  'first day': learnerWith([]),
  'normal day': learnerWith(steadyWork(60, 3, 1)),
  'after a week away': learnerWith(steadyWork(120, 5, 8)),
  'catch-up': learnerWith(steadyWork(160, 4, 30), { budgetSeconds: 300, dailyGoalSeconds: 300 }),
  'clear all due': learnerWith(steadyWork(160, 8, 8), {
    budgetSeconds: null,
    dailyGoalSeconds: null,
  }),
  'words and kanji mixed': learnerWith(
    SUBJECTS.filter((s) => ASKED.has(s.facet))
      .slice(0, 30)
      .map((item, i) => [item, seen(i % 4 === 0 ? [2] : [16, 13, 6], i % 5 === 0 ? [2, 6] : [])]),
    { speeds: [{ exerciseType: 'E4', mode: 'typed', seconds: 11 }] },
  ),
};
