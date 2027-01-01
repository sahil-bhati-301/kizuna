export * from './grading/index.js';
export * from './session/index.js';
export * from './domain/exercises/index.js';
export { hashSpec, putSpecs } from './infra/exercise-spec-repo.js';
export {
  BRAKE_SHARE,
  EXERCISE_TYPE,
  LEARNING_RECALL,
  LESSON_CARD_SECONDS,
  MAX_ITEMS,
  RETEACH_AFTER_DAYS,
  selectItems,
  WORD_CARD_SECONDS,
} from './domain/select.js';
export type {
  Candidates,
  KnownItem,
  PlannerConfig,
  ReasonCode,
  SelectedItem,
  Selection,
  StudyItem,
  Workload,
} from './domain/select.js';
export { PLANNER_VERSION, planSession } from './domain/planner.js';
export type { PlannedExercise, PlannedItem, SessionFacet, SessionPlan } from './domain/planner.js';
export {
  curriculumWords,
  defaultTrack,
  isCurriculumWord,
  LOOK_ALIKE_SCORE,
  offerNew,
  offerWords,
  waitingWords,
  WORD_UNLOCK_STABILITY,
} from './domain/curriculum.js';
export type { CurriculumWord, LessonPlace, TrackKanji } from './domain/curriculum.js';
export { sequence } from './domain/sequence.js';
export type { SequenceItem } from './domain/sequence.js';
export { getSession, startSession } from './app/start-session.js';
export type {
  SessionView,
  StartSessionDeps,
  StartSessionRequest,
  StartSessionResult,
  StudyLearner,
} from './app/start-session.js';
export { sessionRepo } from './infra/session-repo.js';
export type { SessionRecord } from './infra/session-repo.js';
export type { ExerciseProgress, SessionProgress } from './domain/progress.js';
// W08-6: saving answers and completing. Server only, on the caller's `UserTx`.
export { submitAnswers } from './app/submit-answers.js';
export type { AnswerOutcome, SubmitAnswersResult } from './app/submit-answers.js';
export { isPractice, judge } from './domain/answers.js';
export type { JudgedAnswer, SubmittedAnswer } from './domain/answers.js';
// W10-6: "I already know this". Server only, on the caller's `UserTx`.
export { markKnown } from './app/mark-known.js';
export { completeSession } from './app/complete-session.js';
export type { CompleteSessionResult, SessionCompletedPayload } from './app/complete-session.js';
export type { SessionSummary, SummaryItem } from './domain/summary.js';
