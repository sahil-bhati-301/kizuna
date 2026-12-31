import { createSeededRng, type Rng } from '@kizuna/kernel';
import {
  applyAnswer,
  FAMILY_PARAMS,
  gradeAnswer,
  nextInterval,
  retrievability,
  scheduleTyped,
  startTrace,
  type FacetFamily,
  type Grade,
  type LearningDay,
  type Trace,
} from '@kizuna/memory';
import type { AdherenceDay } from './adherence.js';
import { simulateAdherence } from './adherence.js';
import { simulateAnswer } from './answer.js';
import { dayTime, type DayItem } from './day.js';
import { drawLatencyMs } from './latency.js';
import {
  recallProbability,
  reviewGroundTruth,
  startGroundTruth,
  type GroundTruthTrace,
} from './memory.js';
import {
  kanjiFacetsAtLesson,
  listedWords,
  planDay,
  recognitionUnlocked,
  requeueRelearn,
  unlockWordsAmong,
  wordFacets,
  type CurriculumWord,
  type ExerciseMode,
  type PlannerTrace,
  type SimCurriculum,
} from './planner.js';
import {
  DEFAULT_SIM_CONFIG,
  drawItemDifficulty,
  drawLearner,
  type SimConfig,
} from './population.js';
import { createRecallTally, type RecallSummary } from './recall.js';

// W04-3: day-by-day workload simulation with the stub planner and the W04-1 scheduler, and the
// workload gate (platform §8.6; Q1–Q7). Pure: the RNG is injected and every time derives from
// `startAt`, so the same seed gives a byte-identical summary.

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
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
  /** Q1a: daily new-kanji limit. Words are not counted; they unlock by rule. */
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
  /** Relearn steps per trace per day (§6.6); bounds a day when a learner keeps failing. */
  readonly maxRelearnSteps: number;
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

/** Defaults: launch set, 10 new kanji a day (Q1a), 10-minute goal, 180 days, 200 learners (Q3a). */
export const DEFAULT_WORKLOAD_CONFIG: WorkloadConfig = deepFreeze({
  facets: LAUNCH_FACETS,
  newLimit: 10,
  goalMinutes: 10,
  days: 180,
  learners: 200,
  retention: 0.9,
  mcChoices: 4,
  recognitionChoices: 5,
  maxRelearnSteps: 2,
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
  /** Planner capacity (Q4a); 0 on days off. */
  readonly capacity: number;
  /** Kanji whose lesson ran today, in curriculum order. */
  readonly newKanji: readonly string[];
  readonly items: readonly DayItem[];
  readonly reviewMs: number;
  readonly totalMs: number;
}

export interface LearnerRun {
  readonly ability: number;
  readonly days: readonly SimDay[];
}

interface SimTrace {
  readonly id: string;
  readonly facet: FacetFamily;
  /** Kanji literal for kanji facets; null for word facets. */
  readonly kanji: string | null;
  readonly difficulty: number;
  trace: Trace;
  truth: GroundTruthTrace;
}

type QueueKind = DayItem['kind'];
interface QueueEntry {
  readonly st: SimTrace;
  readonly kind: QueueKind;
}

const decayOf = (facet: FacetFamily) => FAMILY_PARAMS[facet].w[20]!;

/** Today's exercise type: `recognition` is always MC; Learning follows its step; else typed. */
const modeOf = (st: SimTrace): ExerciseMode =>
  st.facet === 'recognition' ? 'mc' : st.trace.state === 'learning' ? st.trace.step : 'typed';

/**
 * Simulates one learner day by day with the stub planner (AC1, AC2, Q5a). Days off have no
 * items. With `adherent`, the learner studies every day at the population's median ability
 * (Q3b, reported alongside).
 */
export function simulateLearner(
  rng: Rng,
  config: WorkloadConfig,
  curriculum: SimCurriculum,
  options: { readonly adherent?: boolean } = {},
): LearnerRun {
  const { sim } = config;
  const goalMs = config.goalMinutes * MINUTE_MS;
  const start = Date.parse(config.startAt);
  const medianMs = { typed: sim.latency.typed.medianMs, mc: sim.latency.mc.medianMs };
  const facets = config.facets;
  const wantRecognition = facets.includes('recognition');
  const ability = options.adherent ? sim.learner.abilityMedian : drawLearner(rng, sim).ability;
  const adherence: readonly AdherenceDay[] = options.adherent
    ? Array.from({ length: config.days }, () => 'study' as const)
    : simulateAdherence(rng, config.days, sim.adherence);
  const growth = { ...sim.memory, a: ability };

  const literals = curriculum.kanji.map((k) => k.literal);
  const kanjiByLiteral = new Map(curriculum.kanji.map((k) => [k.literal, k]));
  const listed = listedWords(curriculum);
  const wordsByKanji = new Map<string, CurriculumWord[]>();
  for (const w of curriculum.words) {
    if (!listed.has(w.id)) continue;
    for (const k of new Set(w.kanji)) {
      const list = wordsByKanji.get(k);
      if (list) list.push(w);
      else wordsByKanji.set(k, [w]);
    }
  }

  // Traces become eligible on a known day: Learning at `due_at`, graduated when R falls to r.
  // Each one waits in a day bucket, then in `pending` until the planner takes it.
  const buckets: SimTrace[][] = Array.from({ length: config.days }, () => []);
  const pending = new Set<SimTrace>();
  const schedule = (st: SimTrace, today: number) => {
    let at: number;
    const memory = st.trace.memory;
    if (st.trace.state === 'learning' || memory === null) {
      at = st.trace.dueAt.getTime();
    } else {
      const interval = nextInterval(memory.stability, config.retention, decayOf(st.facet));
      // An hour early: the planner itself decides R ≤ r exactly.
      at = memory.lastReviewAt.getTime() + interval * DAY_MS - 3_600_000;
    }
    const day = Math.max(today + 1, Math.ceil((at - start) / DAY_MS));
    if (day < config.days) buckets[day]!.push(st);
  };

  let nextKanji = 0;
  const meaningStability = new Map<string, number>();
  const meaningTraces = new Map<string, SimTrace>();
  const unlocked = new Set<number>();
  const recognitionStarted = new Set<string>();
  /** Kanji whose meaning was rated since the last unlock check (catch-up days defer it). */
  const unlockCandidates = new Set<string>();
  /** Lessons waiting for budget: facets of introduced kanji first, then unlocked words (Q9a). */
  const kanjiLessons: { readonly literal: string; readonly facet: FacetFamily }[] = [];
  const wordLessons: { readonly wordId: number; readonly facet: FacetFamily }[] = [];

  const createTrace = (
    id: string,
    facet: FacetFamily,
    kanji: string | null,
    at: Date,
  ): SimTrace => ({
    id,
    facet,
    kanji,
    difficulty: drawItemDifficulty(rng, facet, sim),
    trace: startTrace(at, { learningDay }),
    truth: startGroundTruth(at, sim.memory),
  });

  const out: SimDay[] = [];
  for (let d = 0; d < config.days; d++) {
    for (const st of buckets[d]!) pending.add(st);
    buckets[d] = [];
    const kind = adherence[d]!;
    if (kind !== 'study') {
      out.push({
        day: d,
        adherence: kind,
        catchUp: false,
        capacity: 0,
        newKanji: [],
        items: [],
        reviewMs: 0,
        totalMs: 0,
      });
      continue;
    }

    const now = new Date(start + d * DAY_MS);
    const byId = new Map<string, SimTrace>();
    const plannerTraces: PlannerTrace[] = [];
    for (const st of pending) {
      byId.set(st.id, st);
      const { trace } = st;
      if (trace.state === 'learning' || trace.memory === null) {
        plannerTraces.push({
          id: st.id,
          state: 'learning',
          mode: modeOf(st),
          dueAt: trace.dueAt,
          retrievability: null,
        });
      } else {
        const t = Math.max(0, (now.getTime() - trace.memory.lastReviewAt.getTime()) / DAY_MS);
        plannerTraces.push({
          id: st.id,
          state: 'graduated',
          mode: modeOf(st),
          dueAt: trace.dueAt,
          retrievability: retrievability(t, trace.memory.stability, decayOf(st.facet)),
        });
      }
    }
    const plan = planDay({
      now,
      traces: plannerTraces,
      curriculum: literals.slice(nextKanji, nextKanji + Math.max(0, config.newLimit)),
      goalMs,
      medianMs,
      newLimit: config.newLimit,
      retention: config.retention,
    });

    let queue: QueueEntry[] = plan.due.map((p) => ({
      st: byId.get(p.id)!,
      kind: p.state === 'learning' ? 'learning' : 'review',
    }));
    const offered = [...plan.newKanji];
    const newKanji: string[] = [];
    const items: DayItem[] = [];
    const touched = new Set<SimTrace>();
    const relearnSteps = new Map<SimTrace, number>();
    /** Q8a: traces whose ground truth already lapsed today. */
    const lapsedToday = new Set<SimTrace>();
    let atMs = now.getTime();
    let elapsed = 0;

    for (;;) {
      if (queue.length === 0) {
        // Q5a, Q9a: lessons spend the budget, one at a time; none starts once the goal is spent,
        // and none on catch-up days. Order: open kanji facets, new kanji, then unlocked words.
        if (plan.catchUp || elapsed >= goalMs) break;
        const lessonAt = new Date(atMs);
        const kanjiLesson = kanjiLessons.shift();
        if (kanjiLesson) {
          const { literal, facet } = kanjiLesson;
          const st = createTrace(`${literal}:${facet}`, facet, literal, lessonAt);
          if (facet === 'meaning') meaningTraces.set(literal, st);
          queue.push({ st, kind: 'lesson' });
          continue;
        }
        const literal = offered.shift();
        if (literal !== undefined) {
          newKanji.push(literal);
          nextKanji++;
          for (const facet of kanjiFacetsAtLesson(facets, kanjiByLiteral.get(literal)!)) {
            kanjiLessons.push({ literal, facet });
          }
          continue;
        }
        const wordLesson = wordLessons.shift();
        if (!wordLesson) break;
        const { wordId, facet } = wordLesson;
        queue.push({
          st: createTrace(`w${wordId}:${facet}`, facet, null, lessonAt),
          kind: 'lesson',
        });
        continue;
      }

      const entry = queue.shift()!;
      const { st } = entry;
      const at = new Date(atMs);
      const mode = modeOf(st);
      const choices = st.facet === 'recognition' ? config.recognitionChoices : config.mcChoices;
      const recall = recallProbability(st.truth, at, { difficulty: st.difficulty });
      const result = simulateAnswer(
        rng,
        mode === 'mc' ? { mode, recall, k: choices } : { mode, recall },
        sim,
      );
      const latencyMs = Math.max(1, Math.round(drawLatencyMs(rng, mode, sim.latency)));
      const correct = result === 'correct';
      const grade = gradeAnswer({ result, hinted: false, attempt: 1 });

      const lateDays =
        entry.kind === 'review' ? (at.getTime() - st.trace.dueAt.getTime()) / DAY_MS : null;
      st.trace = nextTrace(st, entry.kind, mode, grade, at, config.retention);
      const truth = reviewTruthForDay(
        st.truth,
        { correct, at, difficulty: st.difficulty },
        growth,
        lapsedToday.has(st),
      );
      st.truth = truth.truth;
      if (truth.lapsed) lapsedToday.add(st);
      touched.add(st);
      if (st.facet === 'meaning' && st.kanji !== null && st.trace.memory !== null) {
        const s = st.trace.state === 'graduated' ? st.trace.memory.stability : 0;
        meaningStability.set(st.kanji, s);
        unlockCandidates.add(st.kanji);
      }

      items.push({
        kind: entry.kind,
        traceId: st.id,
        facet: st.facet,
        mode,
        ...(mode === 'mc' ? { choices } : {}),
        correct,
        latencyMs,
        truthStability: st.truth.stability,
        lateDays,
      });
      atMs += latencyMs;
      elapsed += latencyMs;

      if (!correct) {
        const steps = relearnSteps.get(st) ?? 0;
        if (steps < config.maxRelearnSteps) {
          relearnSteps.set(st, steps + 1);
          queue = requeueRelearn(queue, { st, kind: 'relearn' });
        }
      }
    }

    const endAt = new Date(atMs);
    const created: SimTrace[] = [];
    if (!plan.catchUp) {
      // New items drop to 0 on catch-up days, so unlocks wait for the next normal day.
      for (const literal of unlockCandidates) {
        if (!wantRecognition || recognitionStarted.has(literal)) continue;
        if (!recognitionUnlocked(meaningTraces.get(literal)?.trace ?? null)) continue;
        recognitionStarted.add(literal);
        created.push(createTrace(`${literal}:recognition`, 'recognition', literal, endAt));
      }
      const candidates: CurriculumWord[] = [];
      const seen = new Set<number>();
      for (const literal of unlockCandidates) {
        for (const w of wordsByKanji.get(literal) ?? []) {
          if (seen.has(w.id)) continue;
          seen.add(w.id);
          candidates.push(w);
        }
      }
      // Q9a: an unlocked word waits for its lessons (one per facet) like a new item.
      for (const id of unlockWordsAmong(candidates, listed, meaningStability, unlocked)) {
        unlocked.add(id);
        for (const facet of wordFacets(facets)) wordLessons.push({ wordId: id, facet });
      }
      unlockCandidates.clear();
    }

    for (const st of touched) {
      pending.delete(st);
      schedule(st, d);
    }
    for (const st of created) schedule(st, d);

    const time = dayTime(items);
    out.push({
      day: d,
      adherence: kind,
      catchUp: plan.catchUp,
      capacity: plan.capacity,
      newKanji,
      items,
      reviewMs: time.reviewMs,
      totalMs: time.totalMs,
    });
  }
  return { ability, days: out };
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
 * The trace after one prompt. Relearn steps are in-session: they move only the MC step and never
 * change S, D or `due_at` (FSRS sees day-scale reviews only). `recognition` has no typed form, so
 * each of its MC (k ≥ 5) answers outside relearn is an FSRS rating.
 */
function nextTrace(
  st: SimTrace,
  kind: QueueKind,
  mode: ExerciseMode,
  grade: Grade,
  at: Date,
  retention: number,
): Trace {
  const { trace, facet } = st;
  if (kind === 'relearn') {
    if (trace.state === 'learning' && mode === 'mc' && facet !== 'recognition') {
      return applyAnswer(trace, { mode, grade, at }, { family: facet, retention, learningDay })
        .trace;
    }
    return trace;
  }
  if (facet === 'recognition') {
    const memory = scheduleTyped(trace.memory, grade, at, { family: facet, retention });
    return grade === 'good' || trace.state === 'graduated'
      ? { state: 'graduated', step: 'mc', memory, dueAt: memory.dueAt }
      : { state: 'learning', step: 'mc', memory, dueAt: learningDay(at, 1) };
  }
  return applyAnswer(trace, { mode, grade, at }, { family: facet, retention, learningDay }).trace;
}

// --- Gate (Q3a, Q6b, Q7a) ---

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

/** Q3a: the gate passes when ≥ 90% of learners pass. */
export function gateVerdict(passed: number, total: number): 'pass' | 'fail' {
  return total > 0 && passed * 10 >= total * 9 ? 'pass' : 'fail';
}

export interface WorkloadSummary {
  readonly format: 'kizuna-sim-workload@1';
  readonly curriculum: string;
  readonly config: {
    readonly facets: readonly FacetFamily[];
    readonly newLimit: number;
    readonly goalMinutes: number;
    readonly days: number;
    readonly learners: number;
    readonly retention: number;
  };
  readonly verdict: 'pass' | 'fail';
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

/**
 * `runWorkloadGate` with a stop after each learner, so that a caller can let its event loop run:
 * 200 learners take about a minute.
 */
export function* workloadGateSteps(
  rng: Rng,
  config: WorkloadConfig,
  curriculum: SimCurriculum,
): Generator<undefined, WorkloadResult> {
  const goalMs = config.goalMinutes * MINUTE_MS;
  const seeds = Array.from({ length: config.learners }, () => rng.nextUint32());
  const adherentSeed = rng.nextUint32();

  const reviewMs: number[] = [];
  const totalMs: number[] = [];
  // Tallied one learner at a time: a run's items are too large to keep for the whole population.
  const recall = createRecallTally();
  const describe = (run: LearnerRun) => ({
    ...summariseLearner(run.days, { goalMs }),
    kanjiIntroduced: run.days.reduce((n, d) => n + d.newKanji.length, 0),
  });
  const learners: ReturnType<typeof describe>[] = [];
  for (const seed of seeds) {
    const run = simulateLearner(createSeededRng(seed), config, curriculum);
    for (const day of run.days) {
      if (day.adherence !== 'study') continue;
      reviewMs.push(day.reviewMs);
      totalMs.push(day.totalMs);
    }
    recall.add(run);
    learners.push(describe(run));
    yield;
  }
  const adherent = describe(
    simulateLearner(createSeededRng(adherentSeed), config, curriculum, { adherent: true }),
  );

  const learnersPassed = learners.filter((l) => l.passed).length;
  const verdict = gateVerdict(learnersPassed, learners.length);
  const summary: WorkloadSummary = {
    format: 'kizuna-sim-workload@1',
    curriculum: curriculum.release.semver,
    config: {
      facets: [...config.facets],
      newLimit: config.newLimit,
      goalMinutes: config.goalMinutes,
      days: config.days,
      learners: config.learners,
      retention: config.retention,
    },
    verdict,
    learnersPassed,
    passRate: learners.length === 0 ? 0 : learnersPassed / learners.length,
    p50DailyMinutes: percentileMinutes(reviewMs, 50),
    p90DailyMinutes: percentileMinutes(reviewMs, 90),
    p50TotalMinutes: percentileMinutes(totalMs, 50),
    p90TotalMinutes: percentileMinutes(totalMs, 90),
    recall: recall.summary(),
    adherent,
    learners,
  };
  return { summary, json: `${JSON.stringify(summary, null, 2)}\n`, verdict };
}

/**
 * AC4: runs the seeded population and the adherent learner, and returns the JSON summary and the
 * verdict. Each learner gets its own RNG seeded from `rng`, so learners do not shift each other.
 */
export function runWorkloadGate(
  rng: Rng,
  config: WorkloadConfig,
  curriculum: SimCurriculum,
): WorkloadResult {
  const steps = workloadGateSteps(rng, config, curriculum);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
