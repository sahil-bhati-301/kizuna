import { z } from 'zod';
import { exerciseSpecSchema, lessonCardSchema } from '../exercises/exercises.js';
import { idempotencyKeyHeaderSchema } from '../pagination/pagination.js';
import type { Route } from './route.js';

// Study sessions (W08-3; web.md §7.3, drills.md §6.1, §6.2). Until content comes from the CDN
// (W10-4) a session carries the texts and answer keys it needs.

/** Why an item is in the session (drills.md §6.2); `FOCUS`, `PROBE` and others come later. */
export const reasonCodeSchema = z.enum(['DUE', 'OVERDUE', 'NEW']);

export const sessionExerciseSchema = z
  .object({
    /** Unique within its session. */
    id: z.string(),
    spec: exerciseSpecSchema,
  })
  .meta({ id: 'SessionExercise' });

export const sessionItemSchema = z
  .object({
    itemType: z.enum(['kanji', 'word']),
    /** The kanji itself, or a word's `ent_seq` as text. */
    itemId: z.string(),
    facet: z.enum(['meaning', 'context', 'word_meaning']),
    reason: reasonCodeSchema,
    /** Only for a new kanji: shown before its first exercise. */
    lessonCard: lessonCardSchema.nullable(),
    /** In the order to show them: a choice, if any, comes before the typed exercise. */
    exercises: z.array(sessionExerciseSchema).min(1),
  })
  .meta({ id: 'SessionItem' });

export const exerciseProgressSchema = z
  .object({
    /** Answers saved for this exercise. */
    answers: z.number().int(),
    /** Whether the first try was right; null until that answer has arrived. */
    firstTryCorrect: z.boolean().nullable(),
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
    /** Empty once the session has expired. */
    items: z.array(sessionItemSchema),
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
