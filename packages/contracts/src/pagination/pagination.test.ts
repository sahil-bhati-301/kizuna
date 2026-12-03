import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  cursorQuerySchema,
  idempotencyKeyHeaderSchema,
  pageSchema,
} from './pagination.js';

describe('cursor query', () => {
  it('defaults the limit and coerces query strings', () => {
    expect(cursorQuerySchema.parse({})).toEqual({ limit: DEFAULT_PAGE_LIMIT });
    expect(cursorQuerySchema.parse({ cursor: 'abc', limit: '10' })).toEqual({
      cursor: 'abc',
      limit: 10,
    });
  });
  it('rejects out-of-range limits and empty cursors', () => {
    expect(() => cursorQuerySchema.parse({ limit: '0' })).toThrow();
    expect(() => cursorQuerySchema.parse({ limit: String(MAX_PAGE_LIMIT + 1) })).toThrow();
    expect(() => cursorQuerySchema.parse({ cursor: '' })).toThrow();
  });
});

describe('page response', () => {
  const schema = pageSchema(z.object({ id: z.string() }));
  it('accepts a page with and without a next cursor', () => {
    expect(schema.parse({ items: [{ id: 'a' }], nextCursor: 'n' }).nextCursor).toBe('n');
    expect(schema.parse({ items: [], nextCursor: null }).nextCursor).toBeNull();
  });
  it('rejects a missing nextCursor and bad items', () => {
    expect(() => schema.parse({ items: [] })).toThrow();
    expect(() => schema.parse({ items: [{ id: 1 }], nextCursor: null })).toThrow();
  });
});

describe('Idempotency-Key header', () => {
  it('accepts a printable key and rejects short, long or spaced keys', () => {
    expect(idempotencyKeyHeaderSchema.parse({ 'Idempotency-Key': 'key-12345678' })).toBeTruthy();
    expect(() => idempotencyKeyHeaderSchema.parse({})).toThrow();
    expect(() => idempotencyKeyHeaderSchema.parse({ 'Idempotency-Key': 'short' })).toThrow();
    expect(() =>
      idempotencyKeyHeaderSchema.parse({ 'Idempotency-Key': 'a'.repeat(129) }),
    ).toThrow();
    expect(() =>
      idempotencyKeyHeaderSchema.parse({ 'Idempotency-Key': 'has space 123' }),
    ).toThrow();
  });
});
