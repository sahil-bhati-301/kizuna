// W07-2 AC5, spec memory.md#concurrency-and-out-of-order-answers: a client time "cannot be later
// than received_at" and "cannot fall more than 24 hours before the session started".
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { clampOccurredAt } from './clamp.js';

const sessionStartedAt = new Date('2026-12-10T08:00:00.000Z');
const receivedAt = new Date('2026-12-10T08:30:00.000Z');
const LOWER = '2026-12-09T08:00:00.000Z';
const UPPER = '2026-12-10T08:30:00.000Z';

describe('clampOccurredAt (W07-2 AC5)', () => {
  it.each([
    ['1 ms before the lower edge', '2026-12-09T07:59:59.999Z', LOWER],
    ['at the lower edge', LOWER, LOWER],
    ['1 ms after the lower edge', '2026-12-09T08:00:00.001Z', '2026-12-09T08:00:00.001Z'],
    ['before the session, within 24 h', '2026-12-10T01:00:00.000Z', '2026-12-10T01:00:00.000Z'],
    ['during the session', '2026-12-10T08:15:00.000Z', '2026-12-10T08:15:00.000Z'],
    ['1 ms before the upper edge', '2026-12-10T08:29:59.999Z', '2026-12-10T08:29:59.999Z'],
    ['at the upper edge', UPPER, UPPER],
    ['1 ms after the upper edge', '2026-12-10T08:30:00.001Z', UPPER],
    ['years too early', '2001-01-01T00:00:00.000Z', LOWER],
    ['years too late', '2099-01-01T00:00:00.000Z', UPPER],
  ])('%s', (_name, occurredAt, expected) => {
    const input = new Date(occurredAt);
    expect(clampOccurredAt(input, { receivedAt, sessionStartedAt }).toISOString()).toBe(expected);
    expect(input.toISOString()).toBe(occurredAt);
  });

  it('stays in bounds, keeps times already inside, and never swaps two answers', () => {
    const lower = Date.parse(LOWER);
    const upper = Date.parse(UPPER);
    const ms = fc.integer({ min: lower - 1e8, max: upper + 1e8 });
    const clamp = (t: number) =>
      clampOccurredAt(new Date(t), { receivedAt, sessionStartedAt }).getTime();
    fc.assert(
      fc.property(ms, ms, (a, b) => {
        const got = clamp(a);
        expect(got).toBeGreaterThanOrEqual(lower);
        expect(got).toBeLessThanOrEqual(upper);
        if (a >= lower && a <= upper) expect(got).toBe(a);
        if (a <= b) expect(got).toBeLessThanOrEqual(clamp(b));
      }),
    );
  });
});
