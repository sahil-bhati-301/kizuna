// @kizuna/sim: synthetic learners for simulation and benchmarks. Dev and CI only.
export { DEFAULT_SIM_CONFIG, drawItemDifficulty, drawLearner } from './domain/population.js';
export type { LatencyProfile, Learner, SimConfig } from './domain/population.js';
export {
  forgettingCurve,
  growStability,
  recallProbability,
  reviewGroundTruth,
  startGroundTruth,
} from './domain/memory.js';
export type { GroundTruthTrace, GrowthParams } from './domain/memory.js';
export { simulateAnswer } from './domain/answer.js';
export type { AnswerPrompt, AnswerResult } from './domain/answer.js';
export { drawLatencyMs } from './domain/latency.js';
export { simulateAdherence } from './domain/adherence.js';
export type { AdherenceDay } from './domain/adherence.js';
