/** One question of a session. The questions of one item share its `item` object. */
export interface Step {
  readonly item: object;
  readonly input: 'choice' | 'typed';
  /** Asked before in this session and missed. */
  readonly repeat: boolean;
}

/** Same rule as the session screen (`REPEAT_AFTER` in apps/web `session-machine.ts`). */
const REPEAT_AFTER = 5;

const insertAt = <S>(steps: readonly S[], at: number, step: S): S[] => [
  ...steps.slice(0, at),
  step,
  ...steps.slice(at),
];

/** Whether the question comes back later in the session: a choice until it is right, a typed one once. */
export const returns = ({ input, repeat }: Step, correct: boolean): boolean =>
  !correct && (input === 'choice' || !repeat);

type IsRelated<S> = (a: S, b: S) => boolean;

/**
 * The place for a step that should stand at `at`: the nearest from there on without a related
 * neighbour, else the nearest before it, not before `min`, else `at` itself.
 */
function freePlace<S>(
  steps: readonly S[],
  step: S,
  at: number,
  min: number,
  isRelated: IsRelated<S>,
): number {
  const isFree = (i: number) =>
    ![steps[i - 1], steps[i]].some((other) => other !== undefined && isRelated(step, other));
  for (let i = at; i <= steps.length; i++) if (isFree(i)) return i;
  for (let i = at - 1; i >= min; i--) if (isFree(i)) return i;
  return at;
}

/**
 * Puts a missed question back after five others, or at the end, and not next to a related one if
 * another place is free. The typed question that waits for a missed choice moves behind it, with as
 * many others in between as before.
 */
export function putBack<S extends Step>(
  missed: S,
  rest: readonly S[],
  isRelated: IsRelated<S> = () => false,
): S[] {
  const others = rest.filter((s) => s.item !== missed.item);
  const usual = Math.min(REPEAT_AFTER, others.length);
  const at = freePlace(others, missed, usual, 1, isRelated);
  const steps = insertAt(others, at, { ...missed, repeat: true });
  const between = rest.findIndex((s) => s.item === missed.item);
  if (between === -1) return steps;
  const typed = rest[between]!;
  const typedAt = Math.min(at + 1 + between, steps.length);
  if (between === 0) return insertAt(steps, typedAt, typed);
  return insertAt(steps, freePlace(steps, typed, typedAt, at + 1, isRelated), typed);
}
