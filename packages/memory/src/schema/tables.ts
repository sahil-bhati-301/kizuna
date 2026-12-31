import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

// Drizzle source for the memory schema (memory.md §7.5, W07-1). Only drizzle-kit reads this file
// (drizzle.config.ts); it is not part of the package entry. Migration: 0011_memory_schema.sql,
// which adds by hand what Drizzle cannot express: PARTITION BY and the partitions of review_event,
// RLS and grants. No foreign keys to other schemas.
export const memorySchema = pgSchema('memory');

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const bytea = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' });

const ITEM_TYPES = sql.raw(`('kanji', 'word')`);
const FACETS = sql.raw(
  `('meaning', 'context', 'word_meaning', 'reading_on', 'reading_kun', 'recognition')`,
);

export const memoryTrace = memorySchema.table(
  'memory_trace',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    itemType: text('item_type').notNull(),
    itemId: text('item_id').notNull(),
    facet: text('facet').notNull(),
    state: text('state').notNull(),
    /** Null until the first FSRS rating, like difficulty and lastReviewAt. */
    stability: doublePrecision('stability'),
    difficulty: doublePrecision('difficulty'),
    lastReviewAt: tstz('last_review_at'),
    dueAt: tstz('due_at'),
    reps: integer('reps').notNull().default(0),
    lapses: integer('lapses').notNull().default(0),
    nEff: doublePrecision('n_eff').notNull().default(0),
    /** When nEff was last updated (W07-1 Q1a); multiple-choice answers count too. */
    nEffAt: tstz('n_eff_at'),
    priorP: doublePrecision('prior_p'),
    /** In-session step of the Learning flow (W07-1 Q1a). */
    learningStep: text('learning_step').notNull(),
    cameBack: boolean('came_back').notNull().default(false),
    source: text('source').notNull(),
    initialState: jsonb('initial_state').notNull(),
    schedulerVersion: text('scheduler_version').notNull(),
    createdAt: tstz('created_at').notNull(),
    replayedAt: tstz('replayed_at'),
    updatedAt: tstz('updated_at').notNull(),
  },
  (t) => [
    unique('memory_trace_user_item_facet_unique').on(t.userId, t.itemType, t.itemId, t.facet),
    index('memory_trace_user_due_idx').on(t.userId, t.dueAt),
    index('memory_trace_user_state_idx').on(t.userId, t.state),
    check('memory_trace_item_type_check', sql`${t.itemType} IN ${ITEM_TYPES}`),
    check('memory_trace_facet_check', sql`${t.facet} IN ${FACETS}`),
    check(
      'memory_trace_state_check',
      sql`${t.state} IN ('new', 'learning', 'review', 'relearning', 'suspended')`,
    ),
    check('memory_trace_learning_step_check', sql`${t.learningStep} IN ('mc', 'typed')`),
    check(
      'memory_trace_source_check',
      sql`${t.source} IN ('lesson', 'self_report', 'placement', 'import')`,
    ),
  ],
);

/** Append-only. PARTITION BY RANGE (received_at), added by hand in the migration. */
export const reviewEvent = memorySchema.table(
  'review_event',
  {
    id: uuid('id').notNull(),
    receivedAt: tstz('received_at').notNull(),
    userId: uuid('user_id').notNull(),
    traceId: uuid('trace_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    occurredAt: tstz('occurred_at').notNull(),
    exerciseType: text('exercise_type').notNull(),
    /** The input of the answer (W09-1). No default: a writer must name it. */
    mode: text('mode').notNull(),
    exerciseSpecHash: bytea('exercise_spec_hash').notNull(),
    responseRaw: text('response_raw'),
    responseNorm: text('response_norm'),
    correct: boolean('correct').notNull(),
    grade: text('grade').notNull(),
    latencyMs: integer('latency_ms'),
    hints: integer('hints').notNull().default(0),
    errorClasses: text('error_classes')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    confusedWith: jsonb('confused_with'),
    countsForScheduling: boolean('counts_for_scheduling').notNull(),
    preS: real('pre_s'),
    preD: real('pre_d'),
    preR: real('pre_r'),
    postS: real('post_s'),
    postD: real('post_d'),
    engineVersionSetId: uuid('engine_version_set_id').notNull(),
    experimentArm: text('experiment_arm'),
    idempotencyKey: text('idempotency_key').notNull(),
  },
  (t) => [
    primaryKey({ name: 'review_event_pkey', columns: [t.id, t.receivedAt] }),
    index('review_event_user_occurred_idx').on(t.userId, t.occurredAt),
    index('review_event_trace_occurred_idx').on(t.traceId, t.occurredAt),
    check('review_event_grade_check', sql`${t.grade} IN ('again', 'good')`),
    check('review_event_mode_check', sql`${t.mode} IN ('typed', 'mc')`),
  ],
);

/** Not partitioned: holds the "save this answer only once" rule (W07-1 Q3a). */
export const reviewIdempotency = memorySchema.table(
  'review_idempotency',
  {
    userId: uuid('user_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    reviewEventId: uuid('review_event_id').notNull(),
    receivedAt: tstz('received_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'review_idempotency_pkey', columns: [t.userId, t.idempotencyKey] }),
    index('review_idempotency_received_idx').on(t.receivedAt),
  ],
);

export const exposureEvent = memorySchema.table(
  'exposure_event',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    itemType: text('item_type').notNull(),
    itemId: text('item_id').notNull(),
    kind: text('kind').notNull(),
    /** Null for contact outside a study session, such as a dictionary lookup. */
    sessionId: uuid('session_id'),
    occurredAt: tstz('occurred_at').notNull(),
  },
  (t) => [
    check('exposure_event_item_type_check', sql`${t.itemType} IN ${ITEM_TYPES}`),
    check('exposure_event_kind_check', sql`${t.kind} IN ('lesson', 'focus', 'sentence', 'lookup')`),
    index('exposure_event_user_item_idx').on(t.userId, t.itemType, t.itemId),
  ],
);

/** A null userId is the population scope (W07-1 Q4a). No reader until parameters are fitted. */
export const schedulerParams = memorySchema.table(
  'scheduler_params',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`kernel.uuid_v7()`),
    userId: uuid('user_id'),
    facetFamily: text('facet_family').notNull(),
    version: text('version').notNull(),
    params: real('params').array().notNull(),
    nReviews: integer('n_reviews').notNull(),
    logLoss: doublePrecision('log_loss'),
    fittedAt: tstz('fitted_at').notNull(),
    active: boolean('active').notNull().default(false),
  },
  (t) => [
    unique('scheduler_params_scope_family_version_unique')
      .on(t.userId, t.facetFamily, t.version)
      .nullsNotDistinct(),
    check('scheduler_params_facet_family_check', sql`${t.facetFamily} IN ${FACETS}`),
  ],
);
