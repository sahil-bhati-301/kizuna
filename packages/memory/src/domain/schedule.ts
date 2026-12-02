import { createEmptyCard, fsrs, generatorParameters, Rating, State, type Card } from 'ts-fsrs';
import type { Grade } from './grade.js';
import { checkRetention, DEFAULT_RETENTION, FAMILY_PARAMS, type FacetFamily } from './params.js';

/** Long-term FSRS state of one trace. Stability in days, difficulty 1–10. */
export interface FsrsMemory {
  readonly stability: number;
  readonly difficulty: number;
  readonly lastReviewAt: Date;
  readonly dueAt: Date;
  readonly reps: number;
  readonly lapses: number;
}

export interface ScheduleOptions {
  readonly family: FacetFamily;
  /** Desired retention r, 0.80–0.95. Default 0.90. */
  readonly retention?: number | undefined;
}

function scheduler(family: FacetFamily, retention: number) {
  return fsrs(
    generatorParameters({
      request_retention: retention,
      // W04-1 Q1a: ts-fsrs seeds fuzz from review time, reps and D·S only, so it stays deterministic.
      enable_fuzz: true,
      // W04-1 Q6a: short-term steps run in-session through the Learning flow.
      enable_short_term: false,
      w: [...FAMILY_PARAMS[family].w],
    }),
  );
}

function toCard(prev: FsrsMemory | null, at: Date): Card {
  if (prev === null) return createEmptyCard(at);
  return {
    due: new Date(prev.dueAt.getTime()),
    stability: prev.stability,
    difficulty: prev.difficulty,
    elapsed_days: 0,
    scheduled_days: 0,
    learning_steps: 0,
    reps: prev.reps,
    lapses: prev.lapses,
    // With short-term steps off, every rated card is in Review.
    state: State.Review,
    last_review: new Date(prev.lastReviewAt.getTime()),
  };
}

/**
 * One typed (scheduling) answer through ts-fsrs. `prev = null` is the first FSRS rating.
 * Pure: the review time comes in as `at`; `prev` is not changed.
 */
export function scheduleTyped(
  prev: FsrsMemory | null,
  grade: Grade,
  at: Date,
  opts: ScheduleOptions,
): FsrsMemory {
  const retention = checkRetention(opts.retention ?? DEFAULT_RETENTION);
  const rating = grade === 'good' ? Rating.Good : Rating.Again;
  const { card } = scheduler(opts.family, retention).next(toCard(prev, at), at, rating);
  return {
    stability: card.stability,
    difficulty: card.difficulty,
    lastReviewAt: new Date((card.last_review ?? at).getTime()),
    dueAt: new Date(card.due.getTime()),
    reps: card.reps,
    lapses: card.lapses,
  };
}

const factor = (decay: number) => Math.pow(0.9, -1 / decay) - 1;

/** R(t) = (1 + f·t/S)^(−d), with f = 0.9^(−1/d) − 1 so that R(S) = 0.9 (spec §4.2). */
export function retrievability(t: number, s: number, decay: number): number {
  return Math.pow(1 + (factor(decay) * t) / s, -decay);
}

/** Days until R falls to r: t = (S/f)·(r^(−1/d) − 1) (spec §4.2). */
export function nextInterval(s: number, r: number, decay: number): number {
  return (s / factor(decay)) * (Math.pow(r, -1 / decay) - 1);
}
