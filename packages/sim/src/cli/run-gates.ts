import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { createSeededRng } from '@kizuna/kernel';
import type { SimCurriculum } from '../domain/curriculum.js';
import {
  gateLearners,
  runGateLearner,
  summariseGate,
  type GateLearnerResult,
  type WorkloadConfig,
  type WorkloadSummary,
} from '../domain/workload.js';
import type { GateTask } from './gate-worker.js';

export interface GateRun {
  readonly seed: number;
  readonly config: WorkloadConfig;
}

/**
 * Runs gates on every processor core, one learner at a time per core. The result does not depend on
 * the number of cores: it is the same as `runWorkloadGate` for each run.
 */
export async function runGates(
  runs: readonly GateRun[],
  snapshot: string,
  curriculum: SimCurriculum,
): Promise<WorkloadSummary[]> {
  const learners = runs.map(({ seed, config }) => gateLearners(createSeededRng(seed), config));
  const tasks = runs.flatMap(({ config }, i) =>
    learners[i]!.map((learner): GateTask => ({ learner, config })),
  );
  // Workers need the built files; the tests run the sources.
  const results = import.meta.url.endsWith('.js')
    ? await inWorkers(tasks, snapshot)
    : tasks.map(({ learner, config }) => runGateLearner(learner, config, curriculum));
  let from = 0;
  return runs.map(({ config }, i) => {
    const own = results.slice(from, (from += learners[i]!.length));
    return summariseGate(own, config, curriculum).summary;
  });
}

async function inWorkers(
  tasks: readonly GateTask[],
  snapshot: string,
): Promise<GateLearnerResult[]> {
  const results = new Array<GateLearnerResult>(tasks.length);
  const count = Math.min(availableParallelism(), tasks.length);
  let next = 0;
  const work = () =>
    new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL('./gate-worker.js', import.meta.url), {
        workerData: { snapshot },
      });
      let current = 0;
      const takeNext = () => {
        if (next === tasks.length) {
          resolve();
          void worker.terminate();
          return;
        }
        current = next++;
        worker.postMessage(tasks[current]);
      };
      worker.on('message', (result: GateLearnerResult) => {
        results[current] = result;
        takeNext();
      });
      worker.on('error', reject);
      worker.on('exit', () => reject(new Error('a simulation worker stopped early')));
      takeNext();
    });
  await Promise.all(Array.from({ length: count }, work));
  return results;
}
