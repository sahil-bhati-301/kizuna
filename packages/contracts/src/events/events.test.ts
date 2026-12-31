import { describe, expect, it } from 'vitest';
import { createFixedClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import { EventParseError, eventRegistry, parseEvent } from './events.js';

const clock = createFixedClock(new Date('2026-01-02T03:04:05.000Z'));
const newId = createIdGenerator({ clock, rng: createSeededRng(1) });
const userId = '0190a5c2-7b3e-7c11-9a2f-3d4e5f607182';

const raw = (type: string, payload: unknown, extra: object = {}) => ({
  id: newId(),
  type,
  occurredAt: clock.now().toISOString(),
  schemaVersion: 1,
  payload,
  ...extra,
});

const reasonOf = (value: unknown) => {
  try {
    parseEvent(value);
  } catch (e) {
    expect(e).toBeInstanceOf(EventParseError);
    return (e as EventParseError).reason;
  }
  return 'accepted';
};

describe('parseEvent', () => {
  it('registers the events of every producer, and TestPing', () => {
    expect(Object.keys(eventRegistry).sort()).toEqual([
      'ReviewRecorded',
      'SessionCompleted',
      'SettingsChanged',
      'TestPing',
      'TraceStageChanged',
      'UserDeleted',
      'UserRegistered',
    ]);
  });
  it('accepts UserDeleted and TestPing', () => {
    const e = parseEvent(raw('UserDeleted', { userId }));
    expect(e.type).toBe('UserDeleted');
    expect(e.payload).toEqual({ userId });
    expect(parseEvent(raw('TestPing', { message: 'hi' })).payload).toEqual({ message: 'hi' });
  });
  it('rejects unknown types', () => {
    expect(reasonOf(raw('Nope', {}))).toBe('unknown_type');
    expect(reasonOf(raw('toString', {}))).toBe('unknown_type');
  });
  it('rejects bad payloads', () => {
    expect(reasonOf(raw('UserDeleted', { userId: 'x' }))).toBe('invalid_payload');
    expect(reasonOf(raw('UserDeleted', {}))).toBe('invalid_payload');
  });
  it('rejects bad envelopes (non-v7 id, bad date, missing version)', () => {
    expect(reasonOf(raw('TestPing', { message: 'a' }, { id: crypto.randomUUID() }))).toBe(
      'invalid_envelope',
    );
    expect(reasonOf(raw('TestPing', { message: 'a' }, { occurredAt: 'yesterday' }))).toBe(
      'invalid_envelope',
    );
    expect(reasonOf({ ...raw('TestPing', { message: 'a' }), schemaVersion: undefined })).toBe(
      'invalid_envelope',
    );
    expect(reasonOf(null)).toBe('invalid_envelope');
  });
});
