import type { ReleaseIndex } from '@kizuna/content';
import { ConflictError, NotFoundError, type EventDeps } from '@kizuna/kernel';
import type { UserTx } from '@kizuna/kernel/db';
import { startTraces, type Learner } from '@kizuna/memory';
import { defaultTrack } from '../domain/curriculum.js';

/**
 * "I already know this" (W10-6): starts the meaning of a school kanji without a lesson, on the
 * caller's transaction. A repeat changes nothing, from another device or at the same moment too. A
 * kanji that the learner has started in a lesson is a `ConflictError` and stays as it is. READ
 * COMMITTED only.
 */
export async function markKnown(
  tx: UserTx,
  deps: EventDeps & { readonly content: ReleaseIndex },
  learner: Learner,
  kanji: string,
): Promise<void> {
  if (!defaultTrack(deps.content).some((k) => k.literal === kanji))
    throw new NotFoundError('No such kanji.');
  const { created, existing } = await startTraces(
    tx,
    deps,
    learner,
    [{ itemType: 'kanji', itemId: kanji, facet: 'meaning' }],
    { source: 'self_report' },
  );
  const [trace] = [...created, ...existing];
  if (trace?.source !== 'self_report')
    throw new ConflictError('You have already started to learn this kanji.');
}
