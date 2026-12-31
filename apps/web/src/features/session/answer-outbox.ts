import { ApiStatusError, type AnswerOutcome, type SubmittedAnswer } from '../../shared/api';

export interface OutboxStatus {
  /** Answers not saved yet. */
  readonly pending: number;
  /** The last try failed; it is tried again. */
  readonly failing: boolean;
  /** Answers the server refused for good, for example after 28 days. */
  readonly lost: number;
}

/** The most answers in one request (`MAX_ANSWERS` in contracts). */
const BATCH = 50;
const FIRST_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;

/** Trying again cannot help: the request itself, or the session, is refused. */
const isFinal = (error: unknown): boolean =>
  error instanceof ApiStatusError && [400, 404, 410].includes(error.status);

/**
 * Sends answers as soon as they are given, one request at a time, and tries again with the same
 * keys until the server has them. It lives as long as the page, also when the learner goes to
 * another screen; keeping answers across a reload is W11-3.
 */
export class AnswerOutbox {
  #queue: SubmittedAnswer[] = [];
  #status: OutboxStatus = { pending: 0, failing: false, lost: 0 };
  #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #sending = false;
  #delay = FIRST_DELAY_MS;

  constructor(
    private readonly send: (answers: SubmittedAnswer[]) => Promise<AnswerOutcome[]>,
    private readonly onOutcome: (outcome: AnswerOutcome) => void,
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly getStatus = (): OutboxStatus => this.#status;

  add(answer: SubmittedAnswer): void {
    this.#queue.push(answer);
    this.#update({});
    // While failing, the waiting retry takes it along.
    if (this.#timer === undefined) void this.#flush();
  }

  /** Tries at once instead of waiting for the next retry. */
  readonly retryNow = (): void => {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    void this.#flush();
  };

  #update(change: Partial<OutboxStatus>): void {
    this.#status = { ...this.#status, ...change, pending: this.#queue.length };
    for (const listener of this.#listeners) listener();
  }

  async #flush(): Promise<void> {
    if (this.#sending) return;
    this.#sending = true;
    while (this.#queue.length > 0) {
      const batch = this.#queue.slice(0, BATCH);
      try {
        const outcomes = await this.send(batch);
        this.#queue.splice(0, batch.length);
        this.#delay = FIRST_DELAY_MS;
        const refused = outcomes.filter((o) => o.status === 'rejected').length;
        this.#update({ failing: false, lost: this.#status.lost + refused });
        outcomes.forEach(this.onOutcome);
      } catch (error) {
        if (!isFinal(error)) {
          this.#timer = setTimeout(this.retryNow, this.#delay);
          this.#delay = Math.min(this.#delay * 2, MAX_DELAY_MS);
          this.#update({ failing: true });
          break;
        }
        // Only these: the next ones may still be accepted.
        this.#queue.splice(0, batch.length);
        this.#update({ failing: false, lost: this.#status.lost + batch.length });
      }
    }
    this.#sending = false;
  }
}

/** By session ID. An outbox outlives its screen, so a learner who comes back meets it again. */
const outboxes = new Map<string, AnswerOutbox>();

export const rememberOutbox = (sessionId: string, outbox: AnswerOutbox): void => {
  outboxes.set(sessionId, outbox);
};

/** Resolves once no answer to this session, given on this page, is waiting to be saved. */
export function answersSent(sessionId: string): Promise<void> {
  const outbox = outboxes.get(sessionId);
  return new Promise((resolve) => {
    if (!outbox || outbox.getStatus().pending === 0) return resolve();
    const stop = outbox.subscribe(() => {
      if (outbox.getStatus().pending > 0) return;
      stop();
      resolve();
    });
  });
}
