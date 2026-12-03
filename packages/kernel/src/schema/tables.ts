import { sql } from 'drizzle-orm';
import { jsonb, pgSchema, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Drizzle source for the kernel schema (platform §7.5). Only drizzle-kit reads this file
// (drizzle.config.ts); it is not part of either package entry. Migration: 0005_kernel_schema.sql.
export const kernelSchema = pgSchema('kernel');

/** UUIDv7 default; `kernel.uuid_v7()` is created at the top of 0005_kernel_schema.sql. */
const uuidV7 = sql`kernel.uuid_v7()`;
const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const outbox = kernelSchema.table('outbox', {
  id: uuid('id').primaryKey().default(uuidV7),
  topic: text('topic').notNull(),
  payload: jsonb('payload').notNull(),
  createdAt: tstz('created_at').notNull().defaultNow(),
  publishedAt: tstz('published_at'),
});

export const auditLog = kernelSchema.table('audit_log', {
  id: uuid('id').primaryKey().default(uuidV7),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  target: text('target'),
  at: tstz('at').notNull().defaultNow(),
  meta: jsonb('meta').notNull().default({}),
});

export const engineVersionSet = kernelSchema.table('engine_version_set', {
  id: uuid('id').primaryKey().default(uuidV7),
  versions: jsonb('versions').notNull().unique(),
});

export const processedEvent = kernelSchema.table(
  'processed_event',
  {
    consumer: text('consumer').notNull(),
    eventId: uuid('event_id').notNull(),
    processedAt: tstz('processed_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.consumer, t.eventId] })],
);
