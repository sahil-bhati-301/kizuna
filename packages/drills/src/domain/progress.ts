export interface ExerciseProgress {
  /** Answers saved for this exercise. */
  readonly answers: number;
  /** ISO time of the earliest answer so far. */
  readonly firstAt: string;
  /** Whether that answer was right without help. */
  readonly firstTryCorrect: boolean;
  /** True once any answer was right. */
  readonly correct: boolean;
  /** True once an answer to it moved its item out of Learning. */
  readonly graduated: boolean;
}
/** By exercise ID; no entry before the first answer. */
export type SessionProgress = Readonly<Record<string, ExerciseProgress>>;

export interface SavedAnswer {
  readonly exerciseId: string;
  /** Clamped. */
  readonly occurredAt: Date;
  readonly correct: boolean;
  /** Right on the first try without help. */
  readonly clean: boolean;
  readonly graduated: boolean;
}

/** Adds newly saved answers. The order they arrive in does not matter, only when they were given. */
export function addToProgress(
  progress: SessionProgress,
  saved: readonly SavedAnswer[],
): SessionProgress {
  const next: Record<string, ExerciseProgress> = { ...progress };
  for (const { exerciseId, occurredAt, correct, clean, graduated } of saved) {
    const at = occurredAt.toISOString();
    const before = next[exerciseId];
    const isFirst = before === undefined || at < before.firstAt;
    // At the same instant a miss wins, so that the order still does not matter.
    const isTie = before?.firstAt === at;
    next[exerciseId] = {
      answers: (before?.answers ?? 0) + 1,
      firstAt: isFirst ? at : before.firstAt,
      firstTryCorrect: isFirst ? clean : before.firstTryCorrect && (clean || !isTie),
      correct: correct || (before?.correct ?? false),
      graduated: graduated || (before?.graduated ?? false),
    };
  }
  return next;
}
