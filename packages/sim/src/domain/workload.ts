import {
  BRAKE_SHARE,
  EXERCISE_TYPE,
  isPractice,
  LEARNING_RECALL,
  LESSON_CARD_SECONDS,
  offerNew,
  offerWords,
  paceNext,
  putBack,
  returns,
  selectItems,
  sequence,
  WORD_CARD_SECONDS,
  type KnownItem,
  type SessionStep,
  type StudyItem,
} from '@kizuna/drills';
import { createSeededRng, type Rng } from '@kizuna/kernel';
import {
  applyAnswer,
  FAMILY_PARAMS,
  gradeAnswer,
  missedDays,
  retrievability,
  reviewAt,
  scheduleTyped,
  startTrace,
  traceStage,
  type Answer,
  type CountingAnswer,
  type FacetFamily,
  type LearningDay,
  type TaughtAgain,
  type Trace,
} from '@kizuna/memory';
import { simulateAdherence, type AdherenceDay } from './adherence.js';
import { simulateAnswer } from './answer.js';
import {
  kanjiFacetsAtLesson,
  recognitionUnlocked,
  wordFacets,
  type SimCurriculum,
} from './curriculum.js';
import { dayTime, type DayItem, type ExerciseMode } from './day.js';
import { drawLatencyMs } from './latency.js';
import {
  recallProbability,
  reteachGroundTruth,
  reviewGroundTruth,
  startGroundTruth,
  type GroundTruthTrace,
} from './memory.js';
import {
  DEFAULT_SIM_CONFIG,
  drawItemDifficulty,
  drawLearner,
  type SimConfig,
} from './population.js';
import { countRecall, sumRecall, type RecallCounts, type RecallSummary } from './recall.js';
import { createSpeedLog } from './speed.js';

// Day-by-day workload simulation with the app's planner (`@kizuna/drills`) and scheduler
// (`@kizuna/memory`), and the workload gate (platform §8.6; W04-3 Q1–Q7, W09-4 Q1). Pure: the RNG is
// injected and every time derives from `startAt`, so the same seed gives a byte-identical summary.

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const CARD_MS = { kanji: LESSON_CARD_SECONDS * 1000, word: WORD_CARD_SECONDS * 1000 };
/** Q3a: a break of at least this many days grants a catch-up grace window. */
const GRACE_BREAK_DAYS = 3;
/** Q3a, Q6b: the grace window is the first 3 study days back. */
const GRACE_STUDY_DAYS = 3;

/** memory §4.1: the v1 launch facet set. */
export const LAUNCH_FACETS: readonly FacetFamily[] = Object.freeze([
  'meaning',
  'context',
  'word_meaning',
]);

export interface WorkloadConfig {
  /** AC3: facet set; `reading_on`, `reading_kun` and `recognition` can be switched on. */
  readonly facets: readonly FacetFamily[];
  /** Daily new-kanji limit. Words are not counted; they unlock by rule. */
  readonly newLimit: number;
  /** Daily time goal (platform §8.6: 10 minutes). */
  readonly goalMinutes: number;
  /** Simulated days per learner. */
  readonly days: number;
  /** Q3a: population size. */
  readonly learners: number;
  /** Desired retention r. */
  readonly retention: number;
  /** Choices k for the MC step of the Learning flow. */
  readonly mcChoices: number;
  /** AC3, memory §4.3: `recognition` is MC with k ≥ 5. */
  readonly recognitionChoices: number;
  /** New items stop at this share of the goal. Absent: the planner's own `BRAKE_SHARE`. */
  readonly brakeShare?: number | undefined;
  /** Ends a session once the goal's time is used up; what is left stays undone. The app does not. */
  readonly hardStop: boolean;
  /** First study session (ISO 8601). Learning days start at 04:00 UTC. */
  readonly startAt: string;
  /** Synthetic learner model (W04-2). */
  readonly sim: SimConfig;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/** Defaults: launch set, the app's 5 new kanji a day, 10-minute goal, 180 days, 200 learners (Q3a). */
export const DEFAULT_WORKLOAD_CONFIG: WorkloadConfig = deepFreeze({
  facets: LAUNCH_FACETS,
  newLimit: 5,
  goalMinutes: 10,
  days: 180,
  learners: 200,
  retention: 0.9,
  mcChoices: 4,
  recognitionChoices: 5,
  hardStop: false,
  startAt: '2026-01-05T09:00:00.000Z',
  sim: DEFAULT_SIM_CONFIG,
});

/** A learning day starts at 04:00 UTC (the account rule is W14; this is a fixed stand-in). */
const DAY_START_OFFSET_MS = 4 * 3_600_000;
const learningDay: LearningDay = (from, n) => {
  const day = Math.floor((from.getTime() - DAY_START_OFFSET_MS) / DAY_MS);
  return new Date((day + n) * DAY_MS + DAY_START_OFFSET_MS);
};

/** One simulated study day (or day off). */
export interface SimDay {
  readonly day: number;
  readonly adherence: AdherenceDay;
  readonly catchUp: boolean;
  /** Kanji whose lesson ran today, in curriculum order. */
  readonly newKanji: readonly string[];
  readonly items: readonly DayItem[];
  /** With the cards shown again. */
  readonly reviewMs: number;
  /** Every answer, and the time for the card of each new kanji and word. */
  readonly totalMs: number;
}

export interface LearnerRun {
  readonly ability: number;
  readonly days: readonly SimDay[];
  /** What the learner knows at the end. `id` is the `traceId` of the day items. */
  readonly traces: readonly {
    readonly id: string;
    readonly facet: FacetFamily;
    readonly trace: Trace;
  }[];
}

/** Something the learner may learn or knows, under the name the day items use. */
interface SimItem extends StudyItem {
  /** `<kanji>:<facet>` or `w<id>:<facet>`. */
  readonly traceId: string;
  /** The kanji a word is written with; none for a kanji. */
  readonly kanji: readonly string[];
}

/** A trace as the planner sees it, with what the simulation knows besides. */
interface SimTrace extends KnownItem {
  readonly item: SimItem;
  readonly difficulty: number;
  trace: Trace;
  truth: GroundTruthTrace;
  state: Trace['state'];
  step: Trace['step'];
  reviewAt: Date;
  recall: number;
  missedDays: number;
  /** What `missedDays` is worked out from. */
  readonly counting: CountingAnswer[];
  readonly taughtAgain: TaughtAgain[];
}

/** An item of one session; `st` is null until a new item has its first answer. */
interface SessionItem {
  readonly item: SimItem;
  readonly kind: DayItem['kind'];
  /** Whether the item had left Learning when the session was planned (W09-5). */
  readonly graduated: boolean;
  /** Its card is shown again (W10-5). */
  readonly reteach: boolean;
  st: SimTrace | null;
}
interface Question extends SessionStep {
  readonly item: SessionItem;
}

/** About the same kanji or word, or about a word and a kanji in it. */
const isRelated = ({ item: { item: a } }: Question, { item: { item: b } }: Question): boolean =>
  a.itemType === b.itemType
    ? a.itemId === b.itemId
    : a.kanji.includes(b.itemId) || b.kanji.includes(a.itemId);

function recallNow({ trace, facet }: SimTrace, now: Date): number {
  if (trace.memory === null) return 0;
  const { stability, lastReviewAt } = trace.memory;
  const days = Math.max(0, now.getTime() - lastReviewAt.getTime()) / DAY_MS;
  // The 21st FSRS-6 weight is the decay.
  return retrievability(days, stability, FAMILY_PARAMS[facet].w[20]!);
}

/**
 * Simulates one learner day by day: one session a study day, planned, ordered and scheduled by the
 * app's own rules (W09-4). Days off have no items. With `adherent`, the learner studies every day at
 * the population's median ability (Q3b, reported alongside).
 */
export function simulateLearner(
  rng: Rng,
  config: WorkloadConfig,
  curriculum: SimCurriculum,
  options: { readonly adherent?: boolean } = {},
): LearnerRun {
  const { sim, facets, retention } = config;
  const goalMs = config.goalMinutes * MINUTE_MS;
  const start = Date.parse(config.startAt);
  const ability = options.adherent ? sim.learner.abilityMedian : drawLearner(rng, sim).ability;
  const adherence: readonly AdherenceDay[] = options.adherent
    ? Array.from({ length: config.days }, () => 'study' as const)
    : simulateAdherence(rng, config.days, sim.adherence);
  const growth = { ...sim.memory, a: ability };

  const words = curriculum.words.map(({ id, kanji }) => ({ itemId: String(id), kanji }));
  const kanjiOfWord = new Map(words.map((w) => [w.itemId, w.kanji]));
  const kanjiItem = (literal: string, facet: FacetFamily): SimItem => ({
    itemType: 'kanji',
    itemId: literal,
    facet,
    traceId: `${literal}:${facet}`,
    kanji: [],
  });

  /** Every trace, in the order they started, which is also the order of their IDs. */
  const known: SimTrace[] = [];
  const traceOf = new Map<string, SimTrace>();
  /** Kanji not yet introduced, each with the facets of its lesson. */
  let kanjiLessons = curriculum.kanji
    .map((k) => ({
      literal: k.literal,
      lookAlikes: k.lookAlikes ?? [],
      items: kanjiFacetsAtLesson(facets, k).map((facet) => kanjiItem(k.literal, facet)),
    }))
    .filter((k) => k.items.length > 0);
  /** New facets of kanji already introduced, which wait for room in a session. */
  let openFacets: SimItem[] = [];
  const recognitionOffered = new Set<string>();
  /** Kanji whose meaning was rated since recognition was last offered (catch-up days defer it). */
  const ratedKanji = new Set<string>();
  const speedLog = createSpeedLog();
  /** Words whose card the learner has seen. */
  const metWords = new Set<string>();

  /** The first answer to a new item starts its trace (W08-3 Q2a). */
  const startItem = (item: SimItem, at: Date): SimTrace => {
    const trace = startTrace(at, { learningDay });
    const st: SimTrace = {
      id: String(known.length).padStart(6, '0'),
      itemType: item.itemType,
      itemId: item.itemId,
      facet: item.facet,
      item,
      difficulty: drawItemDifficulty(rng, item.facet, sim),
      startedAt: at,
      trace,
      truth: startGroundTruth(at, sim.memory),
      state: trace.state,
      step: trace.step,
      reviewAt: trace.dueAt,
      recall: 0,
      missedDays: 0,
      counting: [],
      taughtAgain: [],
    };
    known.push(st);
    traceOf.set(item.traceId, st);
    return st;
  };

  const days = adherence.map((kind, d): SimDay => {
    if (kind !== 'study') {
      return {
        day: d,
        adherence: kind,
        catchUp: false,
        newKanji: [],
        items: [],
        reviewMs: 0,
        totalMs: 0,
      };
    }
    const now = new Date(start + d * DAY_MS);
    const sessionId = String(d);
    for (const st of known) {
      // As in `getSnapshot`: only for what is due.
      st.missedDays = 0;
      if (st.reviewAt > now) continue;
      st.recall = recallNow(st, now);
      st.missedDays = missedDays(st.counting, st.taughtAgain, learningDay);
    }

    const notYetYoung = new Set(
      known
        .filter((st) => st.facet === 'meaning' && traceStage(st.trace) === 'learning')
        .map((st) => st.itemId),
    );
    const offeredKanji = offerNew(kanjiLessons, notYetYoung).slice(0, config.newLimit);
    const newWords = offerWords(
      words,
      known.map((st) => ({ ...st.item, stability: st.trace.memory?.stability ?? null })),
      wordFacets(facets),
    ).map((item): SimItem => ({
      ...item,
      traceId: `w${item.itemId}:${item.facet}`,
      kanji: kanjiOfWord.get(item.itemId)!,
    }));
    const offered = new Set(offeredKanji.map((k) => k.literal));
    const fresh = [...openFacets, ...offeredKanji.flatMap((k) => k.items), ...newWords];
    const { items: selected, workload } = selectItems(
      { known, fresh },
      {
        budgetSeconds: goalMs / 1000,
        dailyGoalSeconds: goalMs / 1000,
        newPerDayMax: config.newLimit,
        learningDay,
        speeds: speedLog.speeds(),
        retention,
        brakeShare: config.brakeShare,
      },
      now,
    );

    const freshByKey = new Map(fresh.map((item) => [`${item.itemId} ${item.facet}`, item]));
    const questions = new Map<string, Question>();
    const reteachItems: SessionItem[] = [];
    const toOrder = selected.map((s) => {
      const st = s.traceId === null ? null : known[Number(s.traceId)]!;
      const item = st?.item ?? freshByKey.get(`${s.itemId} ${s.facet}`)!;
      const graduated = st?.state === 'graduated';
      const sessionItem: SessionItem = {
        item,
        kind: st === null ? 'lesson' : graduated ? 'review' : 'learning',
        graduated,
        reteach: s.reason === 'RETEACH',
        st,
      };
      if (sessionItem.reteach) reteachItems.push(sessionItem);
      // Recognition has no typed form; the planner does not know that yet (W30).
      const inputs = s.facet === 'recognition' ? (['choice'] as const) : s.inputs;
      const recall = st === null ? null : graduated ? st.recall : LEARNING_RECALL;
      return {
        itemType: s.itemType,
        itemId: s.itemId,
        kanji: item.kanji,
        recall,
        exercises: inputs.map((input) => {
          const id = `x${questions.size + 1}`;
          questions.set(id, { item: sessionItem, input, repeat: false, recall });
          return { id, kind: `${EXERCISE_TYPE[s.facet]} ${input}`, input };
        }),
      };
    });

    const order = sequence(toOrder, rng.nextUint32()).map((id) => questions.get(id)!);
    /** One card for each new kanji and word and each one taught again, before its first question. */
    const carded = new Set<string>();
    let steps: readonly Question[] = order.flatMap((question) => {
      const { reteach, item } = question.item;
      const subject = `${item.itemType} ${item.itemId}`;
      const isNew =
        item.itemType === 'kanji' ? offered.has(item.itemId) : !metWords.has(item.itemId);
      if (!(isNew || reteach) || carded.has(subject)) return [question];
      carded.add(subject);
      return [{ ...question, input: 'card' }, question];
    });
    /** For `paceNext`, as on the session screen (W11-1). */
    const recent: boolean[] = [];
    const shown: (typeof steps)[number][] = [];
    let isEasier = false;
    const items: DayItem[] = [];
    const newKanji = new Set<string>();
    /** Q8a: traces whose ground truth already lapsed today. */
    const lapsedToday = new Set<SimTrace>();
    let elapsed = 0;
    let [newCardMs, cardAgainMs] = [0, 0];
    while (steps.length > 0 && !(config.hardStop && elapsed >= goalMs)) {
      // A card and its question are one turn: never one without the other.
      const hasCard = steps[0]!.input === 'card';
      const [question, ...rest] = hasCard ? steps.slice(1) : steps;
      const { item: asked, input, repeat } = question!;
      const { facet, itemType, itemId, traceId } = asked.item;
      if (hasCard) {
        elapsed += CARD_MS[itemType];
        if (asked.reteach) {
          cardAgainMs += CARD_MS[itemType];
          const isSame = (i: SimItem) => i.itemType === itemType && i.itemId === itemId;
          const cardAt = new Date(now.getTime() + elapsed);
          for (const { st: taught } of reteachItems.filter((i) => isSame(i.item)))
            taught!.truth = reteachGroundTruth(taught!.truth, cardAt, sim.memory);
          // The card is about the kanji or word, so all its counts start again, as in the app.
          for (const other of known)
            if (isSame(other.item)) other.taughtAgain.push({ sessionId, occurredAt: now });
        } else {
          newCardMs += CARD_MS[itemType];
          (itemType === 'kanji' ? newKanji : metWords).add(itemId);
        }
      }
      const at = new Date(now.getTime() + elapsed);
      const st = (asked.st ??= startItem(asked.item, at));
      const mode: ExerciseMode = input === 'choice' ? 'mc' : 'typed';
      const choices = facet === 'recognition' ? config.recognitionChoices : config.mcChoices;
      const recall = recallProbability(st.truth, at, { difficulty: st.difficulty });
      const result = simulateAnswer(
        rng,
        mode === 'mc' ? { mode, recall, k: choices } : { mode, recall },
        sim,
      );
      const latencyMs = Math.max(1, Math.round(drawLatencyMs(rng, mode, sim.latency)));
      const correct = result === 'correct';
      const practice = isPractice(asked, { repeat, attempt: 1 });
      // The only question about recognition is a choice, so that one is a review.
      const isCardChoice = asked.reteach && mode === 'mc' && facet !== 'recognition';
      const kind = isCardChoice ? 'reteach' : repeat ? 'relearn' : asked.kind;
      const lateDays = kind === 'review' ? (at.getTime() - st.reviewAt.getTime()) / DAY_MS : null;

      const grade = gradeAnswer({ result, hinted: false, attempt: 1 });
      st.trace = nextTrace(st.trace, facet, { mode, grade, at, practice }, retention);
      if (!practice && (mode === 'typed' || facet === 'recognition'))
        st.counting.push({ sessionId, occurredAt: at, grade });
      st.state = st.trace.state;
      st.step = st.trace.step;
      st.reviewAt = reviewAt(st.trace, facet, retention, learningDay);
      const truth = reviewTruthForDay(
        st.truth,
        { correct, at, difficulty: st.difficulty },
        growth,
        lapsedToday.has(st),
      );
      st.truth = truth.truth;
      if (truth.lapsed) lapsedToday.add(st);
      speedLog.add(EXERCISE_TYPE[facet], mode, latencyMs);
      if (facet === 'meaning' && st.trace.memory !== null) ratedKanji.add(itemId);

      items.push({
        kind,
        traceId,
        facet,
        mode,
        ...(mode === 'mc' ? { choices } : {}),
        correct,
        practice,
        latencyMs,
        truthStability: st.truth.stability,
        lateDays,
      });
      elapsed += latencyMs;
      if (!repeat) recent.push(correct);
      shown.push(question!);
      ({ waiting: steps, easier: isEasier } = paceNext({
        waiting: returns(question!, correct) ? putBack(question!, rest, isRelated) : rest,
        recent,
        shown,
        lastWasEasier: isEasier,
        isRelated,
      }));
    }

    // What was offered and not started waits for the next session.
    const waits = (item: SimItem) => !traceOf.has(item.traceId);
    const introduced = offeredKanji.filter((k) => newKanji.has(k.literal));
    openFacets = [...openFacets, ...introduced.flatMap((k) => k.items)].filter(waits);
    kanjiLessons = kanjiLessons.filter((k) => !newKanji.has(k.literal));

    if (!workload.catchUp) {
      for (const literal of ratedKanji) {
        const meaning = traceOf.get(`${literal}:meaning`)?.trace ?? null;
        if (
          facets.includes('recognition') &&
          !recognitionOffered.has(literal) &&
          recognitionUnlocked(meaning)
        ) {
          recognitionOffered.add(literal);
          openFacets.push(kanjiItem(literal, 'recognition'));
        }
      }
      ratedKanji.clear();
    }

    const time = dayTime(items);
    return {
      day: d,
      adherence: kind,
      catchUp: workload.catchUp,
      newKanji: introduced.map((k) => k.literal),
      items,
      reviewMs: time.reviewMs + cardAgainMs,
      totalMs: time.totalMs + cardAgainMs + newCardMs,
    };
  });
  const traces = known.map(({ item, facet, trace }) => ({ id: item.traceId, facet, trace }));
  return { ability, days, traces };
}

/**
 * Q8a: one prompt's effect on the ground truth with at most one lapse per trace per day. The
 * first failure of the day lapses S (W04-2 rule); a later failure the same day is not new
 * forgetting, so S stays (the prompt still counts as an exposure). Correct answers follow the
 * normal growth rule. Returns a new trace and whether the trace has lapsed today.
 */
export function reviewTruthForDay(
  truth: GroundTruthTrace,
  review: { readonly correct: boolean; readonly at: Date; readonly difficulty: number },
  params: SimConfig['memory'] & { readonly a: number },
  lapsedToday: boolean,
): { readonly truth: GroundTruthTrace; readonly lapsed: boolean } {
  if (!review.correct && lapsedToday) {
    return {
      truth: { stability: truth.stability, lastReviewAt: new Date(review.at.getTime()) },
      lapsed: true,
    };
  }
  return {
    truth: reviewGroundTruth(truth, review, params),
    lapsed: lapsedToday || !review.correct,
  };
}

/**
 * The trace after one answer, by the app's rules. `recognition` has no typed form, so each of its
 * choices is a rating, except practice.
 */
function nextTrace(trace: Trace, facet: FacetFamily, answer: Answer, retention: number): Trace {
  if (facet !== 'recognition')
    return applyAnswer(trace, answer, { family: facet, retention, learningDay }).trace;
  if (answer.practice) return trace;
  const { grade, at } = answer;
  const memory = scheduleTyped(trace.memory, grade, at, { family: facet, retention });
  return grade === 'good' || trace.state === 'graduated'
    ? { state: 'graduated', step: 'mc', memory, dueAt: memory.dueAt }
    : { state: 'learning', step: 'mc', memory, dueAt: learningDay(at, 1) };
}

// --- Gate (Q3a, Q6b, Q7a; W09-4 Q1a) ---

export interface LearnerSummary {
  readonly daysStudied: number;
  readonly daysWithinGoal: number;
  readonly catchUpDays: number;
  readonly passed: boolean;
}

/**
 * Q3a: a learner passes when review time ≤ goal on ≥ 90% of days studied and every catch-up day
 * falls within the grace after a break of ≥ 3 days: the first 3 study days back (Q6b). A shorter
 * break in between does not restart the grace.
 */
export function summariseLearner(
  days: readonly {
    readonly adherence: AdherenceDay;
    readonly reviewMs: number;
    readonly catchUp: boolean;
  }[],
  opts: { readonly goalMs: number },
): LearnerSummary {
  let daysStudied = 0;
  let daysWithinGoal = 0;
  let catchUpDays = 0;
  let catchUpOutsideGrace = false;
  let offRun = 0;
  let graceLeft = 0;
  for (const day of days) {
    if (day.adherence !== 'study') {
      offRun++;
      continue;
    }
    if (offRun >= GRACE_BREAK_DAYS) graceLeft = GRACE_STUDY_DAYS;
    offRun = 0;
    const inGrace = graceLeft > 0;
    if (graceLeft > 0) graceLeft--;
    daysStudied++;
    if (day.reviewMs <= opts.goalMs) daysWithinGoal++;
    if (day.catchUp) {
      catchUpDays++;
      if (!inGrace) catchUpOutsideGrace = true;
    }
  }
  const passed = !catchUpOutsideGrace && daysWithinGoal * 10 >= daysStudied * 9;
  return { daysStudied, daysWithinGoal, catchUpDays, passed };
}

/** Q7a: nearest-rank percentile of review times in ms, as minutes rounded to 0.01. 0 if empty. */
export function percentileMinutes(valuesMs: readonly number[], p: number): number {
  if (valuesMs.length === 0) return 0;
  const sorted = [...valuesMs].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p * sorted.length) / 100)));
  return Math.round((sorted[rank - 1]! / MINUTE_MS) * 100) / 100;
}

const MIN_PASS_RATE = 0.9;
const MIN_RECALL = 0.8;
/** New kanji the middle learner must meet in `PROGRESS_DAYS` days. */
const MIN_KANJI = 200;
const PROGRESS_DAYS = 180;

export interface GateParts {
  /** Learners who stay within their time, with catch-up only after a break (`summariseLearner`). */
  readonly time: {
    readonly passed: boolean;
    readonly learnersPassed: number;
    readonly passRate: number;
    readonly minPassRate: number;
  };
  /** Due reviews answered right. */
  readonly recall: { readonly passed: boolean; readonly share: number; readonly minShare: number };
  /** New kanji the middle learner met. */
  readonly progress: {
    readonly passed: boolean;
    readonly medianKanji: number;
    readonly minKanji: number;
  };
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  return (sorted[Math.floor((n - 1) / 2)]! + sorted[Math.floor(n / 2)]!) / 2;
}

/** Q1a: staying within the time is only worth something if people also remember and learn. */
export function judgeGate({
  learners,
  recallShare,
  days,
}: {
  readonly learners: readonly { readonly passed: boolean; readonly kanjiIntroduced: number }[];
  readonly recallShare: number;
  readonly days: number;
}): GateParts {
  const some = learners.length > 0;
  const learnersPassed = learners.filter((l) => l.passed).length;
  const passRate = some ? learnersPassed / learners.length : 0;
  const medianKanji = median(learners.map((l) => l.kanjiIntroduced));
  const minKanji = (MIN_KANJI * days) / PROGRESS_DAYS;
  return {
    time: {
      passed: some && passRate >= MIN_PASS_RATE,
      learnersPassed,
      passRate,
      minPassRate: MIN_PASS_RATE,
    },
    recall: {
      passed: some && recallShare >= MIN_RECALL,
      share: recallShare,
      minShare: MIN_RECALL,
    },
    progress: { passed: some && medianKanji >= minKanji, medianKanji, minKanji },
  };
}

export interface WorkloadSummary {
  readonly format: 'kizuna-sim-workload@2';
  readonly curriculum: string;
  readonly config: {
    readonly facets: readonly FacetFamily[];
    readonly newLimit: number;
    readonly goalMinutes: number;
    readonly days: number;
    readonly learners: number;
    readonly retention: number;
    readonly brakeShare: number;
    readonly hardStop: boolean;
    /** ADR-0003: what the results assume about teaching again. */
    readonly reteachStrength: number;
  };
  /** `pass` only if every part of `gate` passes. */
  readonly verdict: 'pass' | 'fail';
  readonly gate: GateParts;
  readonly learnersPassed: number;
  readonly passRate: number;
  /** Q7a: pooled over studied learner-days, review minutes per Q2a. */
  readonly p50DailyMinutes: number;
  readonly p90DailyMinutes: number;
  /** Q2a: total study time (lessons included), reported alongside. */
  readonly p50TotalMinutes: number;
  readonly p90TotalMinutes: number;
  /** W09-6 AC2, AC4: simulated recall over the gated learners (the adherent one left out). */
  readonly recall: RecallSummary;
  /** Q3b: one fully adherent learner at median ability, reported alongside (not gated). */
  readonly adherent: LearnerSummary & { readonly kanjiIntroduced: number };
  readonly learners: readonly (LearnerSummary & { readonly kanjiIntroduced: number })[];
}

export interface WorkloadResult {
  readonly summary: WorkloadSummary;
  /** `summary` as pretty JSON: byte-identical for the same seed and inputs. */
  readonly json: string;
  readonly verdict: 'pass' | 'fail';
}

/** One learner of a gate run. Each has a seed of their own, so learners do not shift each other. */
export interface GateLearner {
  readonly seed: number;
  /** Q3b: studies every day; reported alongside. */
  readonly adherent: boolean;
}

/** What the summary needs to know about a learner: a run itself is too large to keep. */
export interface GateLearnerResult {
  readonly learner: LearnerSummary & { readonly kanjiIntroduced: number };
  readonly recall: RecallCounts;
  /** Per study day. */
  readonly reviewMs: readonly number[];
  readonly totalMs: readonly number[];
}

/** The learners of one run, the adherent one last. */
export function gateLearners(rng: Rng, config: WorkloadConfig): GateLearner[] {
  return Array.from({ length: config.learners + 1 }, (_, i) => ({
    seed: rng.nextUint32(),
    adherent: i === config.learners,
  }));
}

/** Simulates one learner. Independent of the others, so learners can run at the same time. */
export function runGateLearner(
  { seed, adherent }: GateLearner,
  config: WorkloadConfig,
  curriculum: SimCurriculum,
): GateLearnerResult {
  const run = simulateLearner(createSeededRng(seed), config, curriculum, { adherent });
  const studied = run.days.filter((d) => d.adherence === 'study');
  return {
    learner: {
      ...summariseLearner(run.days, { goalMs: config.goalMinutes * MINUTE_MS }),
      kanjiIntroduced: run.days.reduce((n, d) => n + d.newKanji.length, 0),
    },
    recall: countRecall(run),
    reviewMs: studied.map((d) => d.reviewMs),
    totalMs: studied.map((d) => d.totalMs),
  };
}

/** The summary and verdict from the results of `gateLearners`, in their order. */
export function summariseGate(
  results: readonly GateLearnerResult[],
  config: WorkloadConfig,
  curriculum: Pick<SimCurriculum, 'release'>,
): WorkloadResult {
  const gated = results.slice(0, -1);
  const adherent = results.at(-1)!.learner;
  const learners = gated.map((r) => r.learner);
  const reviewMs = gated.flatMap((r) => r.reviewMs);
  const totalMs = gated.flatMap((r) => r.totalMs);
  const recall = sumRecall(gated.map((r) => r.recall));
  const gate = judgeGate({ learners, recallShare: recall.due.share, days: config.days });
  const passedAll = gate.time.passed && gate.recall.passed && gate.progress.passed;
  const verdict = passedAll ? 'pass' : 'fail';
  const summary: WorkloadSummary = {
    format: 'kizuna-sim-workload@2',
    curriculum: curriculum.release.semver,
    config: {
      facets: [...config.facets],
      newLimit: config.newLimit,
      goalMinutes: config.goalMinutes,
      days: config.days,
      learners: config.learners,
      retention: config.retention,
      brakeShare: config.brakeShare ?? BRAKE_SHARE,
      hardStop: config.hardStop,
      reteachStrength: config.sim.memory.reteachStrength,
    },
    verdict,
    gate,
    learnersPassed: gate.time.learnersPassed,
    passRate: gate.time.passRate,
    p50DailyMinutes: percentileMinutes(reviewMs, 50),
    p90DailyMinutes: percentileMinutes(reviewMs, 90),
    p50TotalMinutes: percentileMinutes(totalMs, 50),
    p90TotalMinutes: percentileMinutes(totalMs, 90),
    recall,
    adherent,
    learners,
  };
  return { summary, json: `${JSON.stringify(summary, null, 2)}\n`, verdict };
}

/** AC4: runs the seeded population and the adherent learner, one after the other. */
export function runWorkloadGate(
  rng: Rng,
  config: WorkloadConfig,
  curriculum: SimCurriculum,
): WorkloadResult {
  const results = gateLearners(rng, config).map((l) => runGateLearner(l, config, curriculum));
  return summariseGate(results, config, curriculum);
}
