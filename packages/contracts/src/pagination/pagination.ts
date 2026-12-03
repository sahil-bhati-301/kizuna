import { z } from 'zod';

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;

/** Query for cursor-paginated lists. The cursor is opaque to clients. */
export const cursorQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
});
export type CursorQuery = z.infer<typeof cursorQuerySchema>;

/** Response envelope for a page of items; `nextCursor` is null on the last page. */
export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    nextCursor: z.string().min(1).nullable(),
  });
}
export type Page<T> = { items: T[]; nextCursor: string | null };

/** Header sent on creating writes so retries are safe. */
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const idempotencyKeyHeaderSchema = z.object({
  'Idempotency-Key': z
    .string()
    .min(8)
    .max(128)
    .regex(/^[\x21-\x7e]+$/),
});
export type IdempotencyKeyHeader = z.infer<typeof idempotencyKeyHeaderSchema>;
