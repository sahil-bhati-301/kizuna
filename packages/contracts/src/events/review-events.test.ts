// W07-2 AC6: the two events of `recordReviews`, schemaVersion 1, both carrying `userId`.
import { createFixedClock, createIdGenerator, createSeededRng } from '@kizuna/kernel';
import { describe, expect, it } from 'vitest';
import { EventParseError, parseEvent } from './events.js';

const clock = createFixedClock(new Date('2026-12-10T08:30:00.000Z'));
const newId = createIdGenerator({ clock, rng: createSeededRng(72) });

const recorded = {
  userId: newId(),
  reviewEventId: newId(),
  traceId: newId(),
  sessionId: newId(),
  itemType: 'kanji',
  itemId: 'kanji:海',
  facet: 'meaning',
  exerciseType: 'E1',
  correct: true,
  grade: 'again',
  countsForScheduling: true,
  occurredAt: '2026-12-10T08:15:00.000Z',
  receivedAt: '2026-12-10T08:30:00.000Z',
};
const stageChanged = {
  userId: newId(),
  reviewEventId: newId(),
  traceId: newId(),
  itemType: 'word',
  itemId: 'word:海外',
  facet: 'context',
  from: 'learning',
  to: 'young',
  occurredAt: '2026-12-10T08:15:00.000Z',
};

const parse = (type: string, payload: unknown) =>
  parseEvent({
    id: newId(),
    type,
    occurredAt: clock.now().toISOString(),
    schemaVersion: 1,
    payload,
  });
const reasonOf = (type: string, payload: unknown) => {
  try {
    parse(type, payload);
  } catch (e) {
    expect(e).toBeInstanceOf(EventParseError);
    return (e as EventParseError).reason;
  }
  return 'accepted';
};

describe.each([
  ['ReviewRecorded', recorded],
  ['TraceStageChanged', stageChanged],
] as const)('%s (W07-2 AC6)', (type, payload) => {
  it('keeps every field of a valid payload', () => {
    const e = parse(type, payload);
    expect(e.type).toBe(type);
    expect(e.payload).toEqual(payload);
  });

  it.each(Object.keys(payload))('requires %s', (field) => {
    const partial = Object.fromEntries(Object.entries(payload).filter(([k]) => k !== field));
    expect(reasonOf(type, partial)).toBe('invalid_payload');
  });

  it.each([
    ['userId', 'x'],
    ['reviewEventId', 'x'],
    ['traceId', 'x'],
    ['itemType', 'radical'],
    ['facet', 'writing'],
    ['occurredAt', 'yesterday'],
  ])('refuses a bad %s', (field, value) => {
    expect(reasonOf(type, { ...payload, [field]: value })).toBe('invalid_payload');
  });
});

describe('ReviewRecorded fields', () => {
  it('has only the two v1 grades', () => {
    expect(reasonOf('ReviewRecorded', { ...recorded, grade: 'good' })).toBe('accepted');
    expect(reasonOf('ReviewRecorded', { ...recorded, grade: 'hard' })).toBe('invalid_payload');
  });
  it.each([
    ['sessionId', 'x'],
    ['correct', 'yes'],
    ['countsForScheduling', 1],
    ['receivedAt', 'today'],
  ])('refuses a bad %s', (field, value) => {
    expect(reasonOf('ReviewRecorded', { ...recorded, [field]: value })).toBe('invalid_payload');
  });
});

describe('TraceStageChanged fields', () => {
  it.each(['new', 'learning', 'young', 'mature', 'strong', 'mastered'])(
    'knows the stage %s',
    (stage) => {
      expect(reasonOf('TraceStageChanged', { ...stageChanged, from: stage })).toBe('accepted');
      expect(reasonOf('TraceStageChanged', { ...stageChanged, to: stage })).toBe('accepted');
    },
  );
  it('refuses an unknown stage', () => {
    expect(reasonOf('TraceStageChanged', { ...stageChanged, from: 'burned' })).toBe(
      'invalid_payload',
    );
    expect(reasonOf('TraceStageChanged', { ...stageChanged, to: 'burned' })).toBe(
      'invalid_payload',
    );
  });
});
