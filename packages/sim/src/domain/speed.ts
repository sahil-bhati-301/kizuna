import { medianSeconds, type AnswerSpeed } from '@kizuna/memory';
import type { ExerciseMode } from './day.js';

/** The rule of `getAnswerSpeeds` in memory (W09-1 Q4a), without its database. */
const WINDOW = { maxMs: 60_000, perKind: 100, scan: 2000 };

interface Kind {
  readonly exerciseType: string;
  readonly mode: ExerciseMode;
  /** The usable answers, oldest first; `nth` counts every answer of the learner. */
  readonly answers: { readonly nth: number; readonly ms: number }[];
}

export interface SpeedLog {
  add(exerciseType: string, mode: ExerciseMode, latencyMs: number): void;
  /** Only the kinds with enough recent answers. */
  speeds(): AnswerSpeed[];
}

/** The learner's own answer times. */
export function createSpeedLog(): SpeedLog {
  const kinds = new Map<string, Kind>();
  let count = 0;
  return {
    add(exerciseType, mode, ms) {
      const nth = ++count;
      if (ms > WINDOW.maxMs) return;
      const key = `${exerciseType} ${mode}`;
      let kind = kinds.get(key);
      if (!kind) kinds.set(key, (kind = { exerciseType, mode, answers: [] }));
      kind.answers.push({ nth, ms });
      if (kind.answers.length > WINDOW.perKind) kind.answers.shift();
    },
    speeds: () =>
      [...kinds.values()].flatMap(({ exerciseType, mode, answers }) => {
        const recent = answers.filter((a) => a.nth > count - WINDOW.scan).map((a) => a.ms);
        const seconds = medianSeconds(recent);
        return seconds === null ? [] : [{ exerciseType, mode, seconds }];
      }),
  };
}
