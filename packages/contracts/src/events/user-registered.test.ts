// W06-1 AC3: first sign-in writes a `UserRegistered` event; its payload schema lives here.
// Expected API: `userRegisteredPayloadSchema` (exported from events.ts and src/index.ts) and
// `eventRegistry.UserRegistered`, schemaVersion 1.
import { createFixedClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import { describe, expect, it } from 'vitest';
import * as contracts from '../index.js';
import { EventParseError, eventRegistry, parseEvent } from './events.js';

const clock = createFixedClock(new Date('2026-12-04T09:00:00.000Z'));
const newId = createIdGenerator({ clock, rng: createSeededRng(11) });
const userId = '0190a5c2-7b3e-7c11-9a2f-3d4e5f607182';

const raw = (payload: unknown) => ({
  id: newId(),
  type: 'UserRegistered',
  occurredAt: clock.now().toISOString(),
  schemaVersion: 1,
  payload,
});

describe('UserRegistered event (W06-1 AC3)', () => {
  it('is in the event registry', () => {
    expect(Object.keys(eventRegistry)).toContain('UserRegistered');
  });

  it('is exported from the package entry with its payload schema', () => {
    expect((contracts as Record<string, unknown>).userRegisteredPayloadSchema).toBeDefined();
  });

  it('parses a payload carrying the new user id', () => {
    const schema = (
      eventRegistry as Record<
        string,
        { safeParse(v: unknown): { success: boolean; data?: unknown } }
      >
    ).UserRegistered;
    expect(schema).toBeDefined();
    // Whatever else the payload holds, `userId` is required and must be a UUID.
    const ok = schema!.safeParse({ userId, method: 'magic_link' });
    const minimal = schema!.safeParse({ userId });
    expect(ok.success || minimal.success).toBe(true);
  });

  it('rejects a payload without a valid userId', () => {
    for (const payload of [{}, { userId: 'not-a-uuid' }]) {
      try {
        parseEvent(raw(payload));
        expect.fail('accepted an invalid UserRegistered payload');
      } catch (e) {
        expect(e).toBeInstanceOf(EventParseError);
        expect((e as EventParseError).reason).toBe('invalid_payload');
      }
    }
  });
});
