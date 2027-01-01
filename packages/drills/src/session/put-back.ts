import { isQuestion, type IsRelated, type SessionStep } from './step.js';

/** A missed question returns after this many others, whatever the planned order (drills.md §6.6). */
export const REPEAT_AFTER = 5;

/**
 * Whether the question comes back later in the session: a choice until it is right, a typed one
 * once, because in Learning every miss makes later reviews more frequent (W08-6 Q1a).
 */
export const returns = (
  { input, repeat }: Pick<SessionStep, 'input' | 'repeat'>,
  correct: boolean,
): boolean => !correct && (input === 'choice' || !repeat);

/**
 * The place for a question that should have `usual` others before it: the nearest from there on
 * without a related neighbour, else the nearest before it, not before `min`, else `usual` itself.
 */
function freePlace<S extends SessionStep>(
  steps: readonly S[],
  step: S,
  usual: number,
  min: number,
  isRelated: IsRelated<S>,
): number {
  const others = steps.filter(isQuestion);
  const isFree = (place: number) =>
    ![others[place - 1], others[place]].some(
      (other) => other !== undefined && isRelated(step, other),
    );
  for (let place = usual; place <= others.length; place++) if (isFree(place)) return place;
  for (let place = usual - 1; place >= min; place--) if (isFree(place)) return place;
  return usual;
}

/** Puts a step right behind the `count`-th question: never between a card and its question. */
function insertBehind<S extends SessionStep>(steps: readonly S[], count: number, step: S): S[] {
  let at = 0;
  for (let left = count; left > 0; at++) if (isQuestion(steps[at]!)) left--;
  return [...steps.slice(0, at), step, ...steps.slice(at)];
}

/**
 * Puts a missed question back after five others, or at the end, and not next to a related one if
 * another place is free. The typed question that waits for a missed choice moves behind it, with as
 * many others in between as before: nobody types a meaning before choosing it right.
 */
export function putBack<S extends SessionStep>(
  missed: S,
  rest: readonly S[],
  isRelated: IsRelated<S> = () => false,
): S[] {
  const isSame = (step: S) => isQuestion(step) && step.item === missed.item;
  const others = rest.filter((step) => !isSame(step));
  const usual = Math.min(REPEAT_AFTER, others.filter(isQuestion).length);
  const at = freePlace(others, missed, usual, 1, isRelated);
  const steps = insertBehind(others, at, { ...missed, repeat: true });

  const typed = rest.find(isSame);
  if (!typed) return steps;
  const between = rest.filter(isQuestion).indexOf(typed);
  const typedUsual = Math.min(at + 1 + between, steps.filter(isQuestion).length);
  const typedAt =
    between === 0 ? typedUsual : freePlace(steps, typed, typedUsual, at + 1, isRelated);
  return insertBehind(steps, typedAt, typed);
}
