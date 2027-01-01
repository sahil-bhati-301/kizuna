import { isQuestion, type IsRelated, type SessionStep } from './step.js';

/** Pacing looks at this many answers to first showings, and needs all of them. */
const WINDOW = 8;
/** With a smaller share of them right, an easier question comes next (drills.md §6.6). */
const ENOUGH_RIGHT = 0.7;
/** Related questions have at least this many others in between, as in the plan (drills.md §6.6). */
const GAP = 5;
/** So many of the easiest reviews stay where they are, for the end of the session. */
const KEPT_FOR_THE_END = 2;

export interface PaceInput<S extends SessionStep> {
  /** What is still to do, in order. */
  readonly waiting: readonly S[];
  /** Right or wrong for the answers to first showings, the oldest first. */
  readonly recent: readonly boolean[];
  /** The questions shown so far, the one just answered last; only the last five count. */
  readonly shown: readonly S[];
  /** Whether the question just answered was an easier one: at most every second one is. */
  readonly lastWasEasier: boolean;
  readonly isRelated: IsRelated<S>;
}

export interface Paced<S extends SessionStep> {
  /** The same steps; at most one of them has moved to the front. */
  readonly waiting: readonly S[];
  /** Whether the next question is an easier one. */
  readonly easier: boolean;
}

/** A question about something learnt before that was not asked yet in this session. */
const isReview = <S extends SessionStep>(step: S): step is S & { readonly recall: number } =>
  isQuestion(step) && !step.repeat && typeof step.recall === 'number';

/**
 * Whether the step may go to the front: its choice and its card have been shown, as has every card
 * about something related; it comes no closer to a related question if fewer than five others would
 * be in between; and taking it out makes no neighbours of two related ones.
 */
function isReady<S extends SessionStep>(
  step: S,
  { waiting, shown, isRelated }: Pick<PaceInput<S>, 'waiting' | 'shown' | 'isRelated'>,
): boolean {
  const earlier = waiting.slice(0, waiting.indexOf(step));
  if (earlier.length === 0) return true;
  if (earlier.some((s) => s.item === step.item)) return false;
  if (earlier.some((s) => !isQuestion(s) && isRelated(s, step))) return false;
  const questions = waiting.filter(isQuestion);
  const at = questions.indexOf(step);
  // In front it stands right behind `shown`. A question with `i` others before it there has `i` in
  // between, and the step leaves `at - i - 1` behind: closer only if that was more.
  if (shown.slice(-GAP).some((s) => isRelated(s, step))) return false;
  if (questions.slice(0, Math.min(GAP, at)).some((s, i) => i < at - i - 1 && isRelated(s, step)))
    return false;
  const [before, after] = [questions[at - 1], questions[at + 1]];
  return !(before && after && isRelated(before, after));
}

/**
 * Which step comes next after an answer. When fewer than 70% of the last eight first showings were
 * right, the easiest review that is ready goes to the front; the two easiest of all stay for the
 * end. Otherwise nothing changes. It only reorders. Pure; never call it between a card and its
 * question.
 */
export function paceNext<S extends SessionStep>(input: PaceInput<S>): Paced<S> {
  const { waiting, recent, lastWasEasier } = input;
  const unchanged = { waiting, easier: false };
  const window = recent.slice(-WINDOW);
  if (lastWasEasier || window.length < WINDOW) return unchanged;
  if (window.filter(Boolean).length / WINDOW >= ENOUGH_RIGHT) return unchanged;

  const reviews = waiting.filter(isReview);
  // Sorting keeps equal ones in order: the later one stays for the end, the earlier one is taken.
  const kept = new Set<S>(
    [...reviews]
      .reverse()
      .sort((a, b) => b.recall - a.recall)
      .slice(0, KEPT_FOR_THE_END),
  );
  const next = reviews
    .filter((step) => !kept.has(step))
    .sort((a, b) => b.recall - a.recall)
    .find((step) => isReady(step, input));
  if (!next) return unchanged;
  return { waiting: [next, ...waiting.filter((step) => step !== next)], easier: true };
}
