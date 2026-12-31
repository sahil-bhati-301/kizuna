import { sql } from 'drizzle-orm';
import { check, customType, jsonb, pgSchema, text, timestamp } from 'drizzle-orm/pg-core';

// Drizzle source for the drills schema (drills.md §7.5, W08-2). Only drizzle-kit reads this file
// (drizzle.config.ts); it is not part of the package entry. Grants are hand-written in the
// migrations. No foreign keys to other schemas.
export const drillsSchema = pgSchema('drills');

const bytea = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' });

/** Shared by all learners: no `user_id` and never any learner data. */
export const exerciseSpec = drillsSchema.table(
  'exercise_spec',
  {
    /** SHA-256 over the canonical JSON of `spec`; `memory.review_event` points here. */
    hash: bytea('hash').primaryKey(),
    exerciseType: text('exercise_type').notNull(),
    spec: jsonb('spec').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [check('exercise_spec_hash_check', sql`octet_length(${t.hash}) = 32`)],
);
