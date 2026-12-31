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

/**
 * Puts a missed question back after five others, or at the end. The typed question that waits for a
 * missed choice moves behind it, with as many others in between as before.
 */
export function putBack<S extends Step>(missed: S, rest: readonly S[]): S[] {
  const others = rest.filter((s) => s.item !== missed.item);
  const at = Math.min(REPEAT_AFTER, others.length);
  const steps = insertAt(others, at, { ...missed, repeat: true });
  const between = rest.findIndex((s) => s.item === missed.item);
  return between === -1 ? steps : insertAt(steps, at + 1 + between, rest[between]!);
}
