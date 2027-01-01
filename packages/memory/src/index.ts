export { gradeAnswer } from './domain/grade.js';
export type { Grade, AnswerFacts } from './domain/grade.js';
export {
  DEFAULT_RETENTION,
  MIN_RETENTION,
  MAX_RETENTION,
  FACET_FAMILIES,
  FAMILY_PARAMS,
  SCHEDULER_VERSION,
  InvalidRetentionError,
  checkRetention,
} from './domain/params.js';
export type { FacetFamily, FamilyParams } from './domain/params.js';
export { scheduleTyped, retrievability, nextInterval } from './domain/schedule.js';
export type { FsrsMemory, ScheduleOptions } from './domain/schedule.js';
export { startTrace, applyAnswer } from './domain/learning.js';
export { startKnownTrace, KNOWN_STABILITY_DAYS } from './domain/known-trace.js';
export type {
  Trace,
  TraceState,
  LearningStep,
  LearningDay,
  Answer,
  AnswerOutcome,
  LearningContext,
} from './domain/learning.js';
export { reviewAt } from './domain/review-at.js';
export { missedDays } from './domain/missed-days.js';
export type { CountingAnswer, TaughtAgain } from './domain/missed-days.js';
export { traceStage } from './domain/stage.js';
export type { Stage } from './domain/stage.js';
export { clampOccurredAt } from './domain/clamp.js';
export { replayTrace } from './domain/replay.js';
export type { SchedulingEvent, ReplayBase, ReplayStep, ReplayResult } from './domain/replay.js';
export {
  BASE_EVIDENCE,
  DEFAULT_PRIOR,
  EVIDENCE_FADE_DAYS,
  addEvidence,
  fadeEvidence,
  recallBelief,
} from './domain/uncertainty.js';
export type { BeliefTrace, Evidence, RecallBelief } from './domain/uncertainty.js';
export { kanjiMastery, LAUNCH_FACETS } from './domain/mastery.js';
export type {
  KanjiMastery,
  MasteryOptions,
  MasteryTrace,
  ReadingSegment,
} from './domain/mastery.js';
// W07-4: the planner's view of a learner. Server only.
export { getSnapshot } from './app/get-snapshot.js';
export type { MemorySnapshot, SnapshotTrace } from './app/get-snapshot.js';
// W09-1: the learner's own answer times. The median is pure; the query is server only.
export { getAnswerSpeeds } from './app/get-answer-speeds.js';
export { medianSeconds } from './domain/answer-speed.js';
export type { AnswerSpeed } from './domain/answer-speed.js';
// W07-2: commands. Server only; they run on the caller's `UserTx`.
export { startTraces } from './app/start-traces.js';
export type { Learner, LessonItem, StartedTrace, StartTracesResult } from './app/start-traces.js';
export { recordReviews } from './app/record-reviews.js';
export type {
  MemoryDeps,
  ReviewAnswer,
  ReviewBatch,
  ReviewOutcome,
  RecordReviewsResult,
  ReviewRecordedPayload,
  TraceStageChangedPayload,
} from './app/record-reviews.js';
export type { LoadCheckpoint, TraceCheckpoint } from './app/rebuild-trace.js';
// W07-1: repositories over the memory schema. Server only; every method takes a `UserTx`.
export { traceRepo } from './infra/trace-repo.js';
export type { TraceRecord, TraceProgress, TraceSource } from './infra/trace-repo.js';
export type { TraceRecordState } from './domain/row-mapping.js';
export { reviewEventRepo } from './infra/review-event-repo.js';
export type { RecentLatencies, ReviewEventRecord } from './infra/review-event-repo.js';
export { reviewIdempotencyRepo } from './infra/review-idempotency-repo.js';
export type { IdempotencyClaim, ClaimResult } from './infra/review-idempotency-repo.js';
export { exposureRepo } from './infra/exposure-repo.js';
export type { ExposureRecord, ExposureKind } from './infra/exposure-repo.js';
export type { ItemType, Facet } from './infra/types.js';
