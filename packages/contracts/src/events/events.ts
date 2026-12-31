import { z } from 'zod';

/** Envelope shared by every domain event; `payload` is checked against the registry. */
export const eventEnvelopeSchema = z.object({
  id: z.uuidv7(),
  type: z.string().min(1),
  occurredAt: z.iso.datetime(),
  schemaVersion: z.number().int().min(1),
  payload: z.unknown(),
});
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

export const userDeletedPayloadSchema = z.object({ userId: z.uuid() });
export type UserDeletedPayload = z.infer<typeof userDeletedPayloadSchema>;

/**
 * First sign-in created the user (W06-1 AC3). Written in the sign-up transaction with the user and
 * their settings. `method`: how the learner signed up.
 */
export const userRegisteredPayloadSchema = z.object({
  userId: z.uuid(),
  method: z.enum(['magic_link', 'google']),
});
export type UserRegisteredPayload = z.infer<typeof userRegisteredPayloadSchema>;

/**
 * A learner changed their settings (W06-5). Written in the PATCH transaction only when something
 * changed. `changed` lists the fields (by API name) whose values differ; values are not carried.
 */
export const settingsChangedPayloadSchema = z.object({
  userId: z.uuid(),
  changed: z.array(z.string()).min(1),
});
export type SettingsChangedPayload = z.infer<typeof settingsChangedPayloadSchema>;

const itemTypeSchema = z.enum(['kanji', 'word']);
const facetSchema = z.enum([
  'meaning',
  'context',
  'word_meaning',
  'reading_on',
  'reading_kun',
  'recognition',
]);
const traceStageSchema = z.enum(['new', 'learning', 'young', 'mature', 'strong', 'mastered']);

/**
 * A graded answer was saved (W07-2). One per new review event, written in its transaction; a
 * repeated answer yields none. `occurredAt` is the clamped client time. `countsForScheduling` is
 * false for multiple choice, and for practice: the repeat of a graduated item in the same session
 * (W09-5). A correct answer that needed help has grade `again`.
 */
export const reviewRecordedPayloadSchema = z.object({
  userId: z.uuid(),
  reviewEventId: z.uuid(),
  traceId: z.uuid(),
  sessionId: z.uuid(),
  itemType: itemTypeSchema,
  itemId: z.string().min(1),
  facet: facetSchema,
  exerciseType: z.string().min(1),
  correct: z.boolean(),
  grade: z.enum(['again', 'good']),
  countsForScheduling: z.boolean(),
  occurredAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
});
export type ReviewRecordedPayload = z.infer<typeof reviewRecordedPayloadSchema>;

/** The answer in `reviewEventId` moved its trace to another stage (W07-2, memory §4.6). */
export const traceStageChangedPayloadSchema = z.object({
  userId: z.uuid(),
  reviewEventId: z.uuid(),
  traceId: z.uuid(),
  itemType: itemTypeSchema,
  itemId: z.string().min(1),
  facet: facetSchema,
  from: traceStageSchema,
  to: traceStageSchema,
  occurredAt: z.iso.datetime(),
});
export type TraceStageChangedPayload = z.infer<typeof traceStageChangedPayloadSchema>;

/**
 * A learner finished a session (W08-6). Once per session, in the transaction that completes it.
 * The counts are those of the summary; answers that arrive later do not change them, and a session
 * may be finished with no answers at all.
 */
export const sessionCompletedPayloadSchema = z.object({
  userId: z.uuid(),
  sessionId: z.uuid(),
  mode: z.enum(['daily']),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime(),
  answers: z.number().int().min(0),
  exercisesAnswered: z.number().int().min(0),
  firstTryCorrect: z.number().int().min(0),
  kanjiStarted: z.number().int().min(0),
  kanjiGraduated: z.number().int().min(0),
});
export type SessionCompletedPayload = z.infer<typeof sessionCompletedPayloadSchema>;

/** For W05-4 outbox tests only. Not produced by any module. */
export const testPingPayloadSchema = z.object({ message: z.string() });
export type TestPingPayload = z.infer<typeof testPingPayloadSchema>;

/**
 * Event type to payload schema. Producer WPs add their event here with schemaVersion 1.
 */
export const eventRegistry = {
  UserDeleted: userDeletedPayloadSchema,
  UserRegistered: userRegisteredPayloadSchema,
  SettingsChanged: settingsChangedPayloadSchema,
  ReviewRecorded: reviewRecordedPayloadSchema,
  TraceStageChanged: traceStageChangedPayloadSchema,
  SessionCompleted: sessionCompletedPayloadSchema,
  TestPing: testPingPayloadSchema,
} as const;
export type EventType = keyof typeof eventRegistry;

export type EventPayloads = { [K in EventType]: z.infer<(typeof eventRegistry)[K]> };

export type ParsedEvent = {
  [K in EventType]: Omit<EventEnvelope, 'type' | 'payload'> & {
    type: K;
    payload: EventPayloads[K];
  };
}[EventType];

export type EventParseErrorReason = 'invalid_envelope' | 'unknown_type' | 'invalid_payload';

export class EventParseError extends Error {
  readonly reason: EventParseErrorReason;
  readonly eventType: string | undefined;
  readonly issues: readonly z.core.$ZodIssue[];

  constructor(
    reason: EventParseErrorReason,
    eventType: string | undefined,
    issues: readonly z.core.$ZodIssue[] = [],
  ) {
    super(`Cannot parse event${eventType ? ` ${eventType}` : ''}: ${reason}`);
    this.name = 'EventParseError';
    this.reason = reason;
    this.eventType = eventType;
    this.issues = issues;
  }
}

function isEventType(type: string): type is EventType {
  return Object.hasOwn(eventRegistry, type);
}

/** Validates the envelope, then the payload against the registry. Throws `EventParseError`. */
export function parseEvent(raw: unknown): ParsedEvent {
  const envelope = eventEnvelopeSchema.safeParse(raw);
  if (!envelope.success)
    throw new EventParseError('invalid_envelope', undefined, envelope.error.issues);
  const { type } = envelope.data;
  if (!isEventType(type)) throw new EventParseError('unknown_type', type);
  const payload = eventRegistry[type].safeParse(envelope.data.payload);
  if (!payload.success) throw new EventParseError('invalid_payload', type, payload.error.issues);
  return { ...envelope.data, type, payload: payload.data } as ParsedEvent;
}
