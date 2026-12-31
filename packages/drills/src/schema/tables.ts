import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  customType,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

// Drizzle source for the drills schema (drills.md §7.5, W08-2). Only drizzle-kit reads this file
// (drizzle.config.ts); it is not part of the package entry. Grants are hand-written in the
// migrations. No foreign keys to other schemas.
export const drillsSchema = pgSchema('drills');

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const bytea = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' });

/** Shared by all learners: no `user_id` and never any learner data. */
export const exerciseSpec = drillsSchema.table(
  'exercise_spec',
  {
    /** SHA-256 over the canonical JSON of `spec`; `memory.review_event` points here. */
    hash: bytea('hash').primaryKey(),
    exerciseType: text('exercise_type').notNull(),
    spec: jsonb('spec').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [check('exercise_spec_hash_check', sql`octet_length(${t.hash}) = 32`)],
);

/** One study session of one learner (W08-3). RLS, like every table with a `user_id`. */
export const session = drillsSchema.table(
  'session',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    /** Of the request that started it: a repeat returns this session. */
    idempotencyKey: text('idempotency_key').notNull(),
    mode: text('mode').notNull(),
    /** `expired` is not stored: it follows from `started_at`. */
    status: text('status').notNull(),
    /** Null for the goal "clear all due". */
    budgetS: integer('budget_s'),
    /** Items with specs, lesson cards and reason codes. Never changes. */
    plan: jsonb('plan').notNull(),
    /** An unsigned 32-bit number. */
    seed: bigint('seed', { mode: 'number' }).notNull(),
    plannerVersion: text('planner_version').notNull(),
    /** Per exercise ID: answers saved, first try, right yet. */
    progress: jsonb('progress').notNull(),
    startedAt: tstz('started_at').notNull(),
    completedAt: tstz('completed_at'),
    summary: jsonb('summary'),
  },
  (t) => [
    unique('session_user_idempotency_key_unique').on(t.userId, t.idempotencyKey),
    check('session_mode_check', sql`${t.mode} IN ('daily')`),
    check('session_status_check', sql`${t.status} IN ('active', 'completed')`),
    check(
      'session_completed_check',
      sql`(${t.status} = 'completed') = (${t.completedAt} IS NOT NULL AND ${t.summary} IS NOT NULL)`,
    ),
  ],
);
