import type { UserTx } from '@kizuna/kernel/db';
import { medianSeconds, type AnswerSpeed } from '../domain/answer-speed.js';
import { reviewEventRepo } from '../infra/review-event-repo.js';

/** Over 60 seconds the phone was probably left on the table (W09-1 Q4a). */
const WINDOW = { maxMs: 60_000, perKind: 100, scan: 2000 };

/** The learner's own answer times, only for kinds with enough recent answers. One query. */
export async function getAnswerSpeeds(tx: UserTx): Promise<AnswerSpeed[]> {
  const kinds = await reviewEventRepo.recentLatencies(tx, WINDOW);
  return kinds.flatMap(({ exerciseType, mode, latenciesMs }) => {
    const seconds = medianSeconds(latenciesMs);
    return seconds === null ? [] : [{ exerciseType, mode, seconds }];
  });
}
