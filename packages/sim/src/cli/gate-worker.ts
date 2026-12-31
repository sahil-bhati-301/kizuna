/** A worker thread of `runGates`: simulates one learner per message. */
import { parentPort, workerData } from 'node:worker_threads';
import { runGateLearner, type GateLearner, type WorkloadConfig } from '../domain/workload.js';
import { readSnapshot } from './snapshot.js';

export interface GateTask {
  readonly learner: GateLearner;
  readonly config: WorkloadConfig;
}

const curriculum = readSnapshot((workerData as { snapshot: string }).snapshot);
parentPort!.on('message', ({ learner, config }: GateTask) => {
  parentPort!.postMessage(runGateLearner(learner, config, curriculum));
});
