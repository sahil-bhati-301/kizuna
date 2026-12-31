export * from './grading/index.js';
export * from './domain/exercises/index.js';
export { hashSpec, putSpecs } from './infra/exercise-spec-repo.js';
export { MAX_ITEMS, PLANNER_VERSION, planSession } from './domain/planner.js';
export type {
  PlannedExercise,
  PlannedItem,
  PlannerConfig,
  ReasonCode,
  SessionFacet,
  SessionPlan,
} from './domain/planner.js';
export { getSession, startSession } from './app/start-session.js';
export type {
  SessionView,
  StartSessionDeps,
  StartSessionRequest,
  StartSessionResult,
  StudyLearner,
} from './app/start-session.js';
export { sessionRepo } from './infra/session-repo.js';
export type { ExerciseProgress, SessionProgress, SessionRecord } from './infra/session-repo.js';
