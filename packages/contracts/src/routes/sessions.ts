import { z } from 'zod';
import { exerciseSpecSchema, lessonCardSchema, wordCardSchema } from '../exercises/exercises.js';
import { IDEMPOTENCY_KEY_HEADER, idempotencyKeyHeaderSchema } from '../pagination/pagination.js';
import type { Route } from './route.js';

// Study sessions (W08-3; web.md §7.3, drills.md §6.1, §6.2). Until content comes from the CDN
// (W10-4) a session carries the texts and answer keys it needs.

/**
 * Why an item is in the session (drills.md §6.2); `FOCUS`, `PROBE` and others come later.
 * `RETEACH`: due, and missed on three days in a row, so its card and choice come first (W10-5).
 * `CONTEXT_UNLOCK`: a new word. `RELEARN` is not here: the client gives it to its own repeats.
 */
export const reasonCodeSchema = z.enum(['DUE', 'OVERDUE', 'RETEACH', 'NEW', 'CONTEXT_UNLOCK']);

export const sessionExerciseSchema = z
  .object({
    /** Unique within its session. */
    id: z.string(),
    spec: exerciseSpecSchema,
  })
  .meta({ id: 'SessionExercise' });

/** The place of a new kanji in the track: "lesson 3, 2 of 6". A lesson may take several days. */
export const lessonPlaceSchema = z
  .object({
    number: z.number().int().min(1),
    /** From 1 to `size`. */
    position: z.number().int().min(1),
    size: z.number().int().min(1),
  })
  .meta({ id: 'LessonPlace' });

export const sessionItemSchema = z
  .object({
    itemType: z.enum(['kanji', 'word']),
    /** The kanji itself, or a word's `ent_seq` as text. */
    itemId: z.string(),
    facet: z.enum(['meaning', 'context', 'word_meaning']),
    reason: reasonCodeSchema,
    /**
     * The chance of a right answer when the session was planned; null for a new item. Absent in
     * sessions planned before W11-1, which then go without easier questions after many misses.
     */
    recall: z.number().min(0).max(1).nullable().optional(),
    /**
     * Whether it had left the learning steps when the session was planned: a question about it that
     * comes back in the session is then only practice (W09-5). Absent in older sessions.
     */
    graduated: z.boolean().optional(),
    /** Only for a kanji that is new or taught again: shown before its first exercise. */
    lessonCard: lessonCardSchema.nullable(),
    /** Only for a new kanji. Absent otherwise and in sessions planned before W10-1. */
    lesson: lessonPlaceSchema.optional(),
    /**
     * Only on one item of a word that is new or taught again: shown before its first exercise.
     * Absent otherwise and in older sessions. An item has at most one card.
     */
    wordCard: wordCardSchema.optional(),
    /** A choice, if any, comes before the typed exercise. The session's `order` says when. */
    exercises: z.array(sessionExerciseSchema).min(1),
  })
  .meta({ id: 'SessionItem' });

export const exerciseProgressSchema = z
  .object({
    /** Answers saved for this exercise. */
    answers: z.number().int(),
    /** Whether the earliest answer was right without help. */
    firstTryCorrect: z.boolean(),
    /** True once any answer was right. */
    correct: z.boolean(),
  })
  .meta({ id: 'ExerciseProgress' });

export const sessionSchema = z
  .object({
    id: z.uuid(),
    mode: z.enum(['daily']),
    /** `expired`: unfinished for more than 7 days. It can no longer be resumed. */
    status: z.enum(['active', 'completed', 'expired']),
    startedAt: z.iso.datetime(),
    completedAt: z.iso.datetime().nullable(),
    /**
     * Empty once the session has expired. A new kanji that the learner said they knew is left out,
     * with its exercises in `order` (W10-6).
     */
    items: z.array(sessionItemSchema),
    /**
     * The IDs of all exercises in the order to show them; empty once the session has expired. A
     * session planned before W09-2 has none: show it item by item.
     */
    order: z.array(z.string()).optional(),
    /** By exercise ID; an exercise without an answer has no entry. */
    progress: z.record(z.string(), exerciseProgressSchema),
  })
  .meta({ id: 'Session' });

export const startSessionBodySchema = z
  .object({
    mode: z.literal('daily'),
    /** Default: the learner's daily goal. */
    budgetMinutes: z.number().int().min(1).max(120).optional(),
  })
  .meta({ id: 'StartSession' });

export const startSessionResponseSchema = z
  .object({
    /** Null when there is nothing to study now; then nothing was stored. */
    session: sessionSchema.nullable(),
    /** Without a session: when the next review is, or null if none is planned. */
    nextReviewAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'StartSessionResult' });

export const startSessionRoute = {
  operationId: 'startSession',
  method: 'post',
  path: '/v1/sessions',
  summary: 'Plan and start a study session; the same Idempotency-Key returns the same session',
  headers: idempotencyKeyHeaderSchema,
  body: startSessionBodySchema,
  response: startSessionResponseSchema,
  successStatus: 200,
  errorStatuses: [400, 401, 503],
} as const satisfies Route;

export const getSessionRoute = {
  operationId: 'getSession',
  method: 'get',
  path: '/v1/sessions/{id}',
  summary: 'A session of the signed-in learner: its plan and progress',
  params: z.object({ id: z.uuid() }),
  response: sessionSchema,
  successStatus: 200,
  errorStatuses: [400, 401, 404],
} as const satisfies Route;

/** What the learner did; equals `AnswerResponse` of `drills/grading` (tested there). */
export const answerResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), text: z.string().max(200) }),
  z.object({ kind: z.literal('choice'), optionId: z.string().max(64) }),
  z.object({ kind: z.literal('dont_know') }),
]);

/** The most answers in one request. */
export const MAX_ANSWERS = 50;

export const submittedAnswerSchema = z
  .object({
    /** New for every answer, the same when it is sent again. */
    idempotencyKey: idempotencyKeyHeaderSchema.shape[IDEMPOTENCY_KEY_HEADER],
    exerciseId: z.string().max(64),
    occurredAt: z.iso.datetime(),
    response: answerResponseSchema,
    /**
     * The try within one showing of the exercise: 1 again when it is shown again later. 2 is the
     * second try after another real reading; it is saved but does not change the schedule (W11-1).
     */
    attempt: z.number().int().min(1).max(100),
    hints: z.number().int().min(0).max(100),
    latencyMs: z.number().int().min(0).max(2_147_483_647),
    /** This question was already answered in this session. Absent means false. */
    repeat: z.boolean().optional(),
  })
  .meta({ id: 'SubmittedAnswer' });

export const submitAnswersBodySchema = z
  .object({ answers: z.array(submittedAnswerSchema).min(1).max(MAX_ANSWERS) })
  .meta({ id: 'SubmitAnswers' });

const answerRef = { idempotencyKey: z.string(), exerciseId: z.string() };
const savedAnswerFields = {
  ...answerRef,
  correct: z.boolean(),
  /** What counts as right, to show the learner. */
  accepted: z.array(z.string()),
  /** `stage` and `reviewAt`: the item as it is after the whole batch. */
  stage: z.enum(['new', 'learning', 'young', 'mature', 'strong', 'mastered']),
  reviewAt: z.iso.datetime(),
};
export const answerOutcomeSchema = z
  .discriminatedUnion('status', [
    z.object({ status: z.literal('recorded'), ...savedAnswerFields }),
    /** The key was saved before; `correct` is what was saved then. */
    z.object({ status: z.literal('duplicate'), ...savedAnswerFields }),
    /** Nothing was saved for this answer, and sending it again will not help. */
    z.object({
      status: z.literal('rejected'),
      ...answerRef,
      reason: z.enum(['unknown_exercise', 'key_reused']),
    }),
  ])
  .meta({ id: 'AnswerOutcome' });

export const submitAnswersResponseSchema = z
  .object({
    /** One per answer, in the order sent. */
    answers: z.array(answerOutcomeSchema),
  })
  .meta({ id: 'SubmitAnswersResult' });

export const sessionSummarySchema = z
  .object({
    /** Every answer saved, repeats included. */
    answers: z.number().int(),
    /** Exercises with at least one answer: what `firstTryCorrect` is out of. */
    exercisesAnswered: z.number().int(),
    firstTryCorrect: z.number().int(),
    /** New kanji with at least one answer, without those in `kanjiSkipped`. */
    kanjiStarted: z.number().int(),
    /** New kanji of this session that the learner said they knew already (W10-6). */
    kanjiSkipped: z.number().int(),
    /** New words with at least one answer. */
    wordsStarted: z.number().int(),
    /** Kanji whose learning phase ended in this session: a typed answer was right. */
    kanjiGraduated: z.number().int(),
    /** In plan order. */
    items: z.array(
      z.object({
        itemType: z.enum(['kanji', 'word']),
        itemId: z.string(),
        facet: z.enum(['meaning', 'context', 'word_meaning']),
        /** The next review; null for a new item that was not answered. */
        reviewAt: z.iso.datetime().nullable(),
      }),
    ),
  })
  .meta({ id: 'SessionSummary' });

export const completeSessionResponseSchema = z
  .object({ completedAt: z.iso.datetime(), summary: sessionSummarySchema })
  .meta({ id: 'CompleteSessionResult' });

export const submitAnswersRoute = {
  operationId: 'submitAnswers',
  method: 'post',
  path: '/v1/sessions/{id}/answers',
  summary: 'Grade and save answers; each key is saved once. 410 from 28 days after the start',
  params: z.object({ id: z.uuid() }),
  body: submitAnswersBodySchema,
  response: submitAnswersResponseSchema,
  successStatus: 200,
  errorStatuses: [400, 401, 404, 410],
} as const satisfies Route;

export const completeSessionRoute = {
  operationId: 'completeSession',
  method: 'post',
  path: '/v1/sessions/{id}/complete',
  summary: 'Finish a session and get its summary; a repeat returns the stored one',
  params: z.object({ id: z.uuid() }),
  response: completeSessionResponseSchema,
  successStatus: 200,
  errorStatuses: [400, 401, 404, 409],
} as const satisfies Route;
