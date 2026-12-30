export { gradeAnswer } from './domain/grade.js';
export type { Grade, AnswerFacts } from './domain/grade.js';
export {
  DEFAULT_RETENTION,
  MIN_RETENTION,
  MAX_RETENTION,
  FACET_FAMILIES,
  FAMILY_PARAMS,
  InvalidRetentionError,
  checkRetention,
} from './domain/params.js';
export type { FacetFamily, FamilyParams } from './domain/params.js';
export { scheduleTyped, retrievability, nextInterval } from './domain/schedule.js';
export type { FsrsMemory, ScheduleOptions } from './domain/schedule.js';
export { startTrace, applyAnswer } from './domain/learning.js';
export type {
  Trace,
  TraceState,
  LearningStep,
  LearningDay,
  Answer,
  AnswerOutcome,
  LearningContext,
} from './domain/learning.js';
export { traceStage } from './domain/stage.js';
export type { Stage } from './domain/stage.js';
// W07-1: repositories over the memory schema. Server only; every method takes a `UserTx`.
export { traceRepo } from './infra/trace-repo.js';
export type {
  TraceRecord,
  TraceProgress,
  TraceRecordState,
  TraceSource,
} from './infra/trace-repo.js';
export { reviewEventRepo } from './infra/review-event-repo.js';
export type { ReviewEventRecord } from './infra/review-event-repo.js';
export { reviewIdempotencyRepo } from './infra/review-idempotency-repo.js';
export type { IdempotencyClaim, ClaimResult } from './infra/review-idempotency-repo.js';
export { exposureRepo } from './infra/exposure-repo.js';
export type { ExposureRecord, ExposureKind } from './infra/exposure-repo.js';
export type { ItemType, Facet } from './infra/types.js';
