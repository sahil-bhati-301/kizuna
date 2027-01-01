import { ApiStatusError, type AnswerOutcome, type SubmittedAnswer } from '../../shared/api';
import type { AnswerStore, SessionRef } from './answer-store';

export interface OutboxStatus {
  /** Answers not saved yet, of all sessions. */
  readonly pending: number;
  /** The last try failed; it is tried again. */
  readonly failing: boolean;
  /** 401: the answers wait until the learner signs in. No timer tries again. */
  readonly signedOut: boolean;
  /** Every pending answer is in the browser's storage (true without any). */
  readonly kept: boolean;
  /** Answers the server refused for good and the learner was not told about yet. */
  readonly lost: number;
}

/** The most answers in one request (`MAX_ANSWERS` in contracts). */
const BATCH = 50;
const FIRST_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;

const statusOf = (error: unknown): number | null =>
  error instanceof ApiStatusError ? error.status : null;
/** Trying again cannot help: the request itself, or the session, is refused. */
const FINAL: readonly (number | null)[] = [400, 404, 410];

interface Entry {
  readonly session: SessionRef;
  readonly answer: SubmittedAnswer;
  readonly kept: boolean;
  /** Stored, or not storable: it may be sent. */
  readonly ready: boolean;
}

interface OutboxDeps {
  readonly userId: string;
  readonly store: AnswerStore;
  /** Rejects with `ApiStatusError`, or the network's own error. A 404 is final here. */
  readonly send: (sessionId: string, answers: SubmittedAnswer[]) => Promise<AnswerOutcome[]>;
}

/**
 * Stores each answer in the browser, sends it at once, and tries again with the same key until the
 * server has it (W11-3). One per page and learner, for all sessions, also those of earlier visits.
 * One request at a time, with answers to one session, in the order they were given.
 */
export class AnswerOutbox {
  #queue: readonly Entry[] = [];
  #status: OutboxStatus = { pending: 0, failing: false, signedOut: false, kept: true, lost: 0 };
  #listeners = new Set<() => void>();
  #outcomeListeners = new Set<(sessionId: string, outcome: AnswerOutcome) => void>();
  /** Settled here. The storage may still have called them unsaved a moment ago. */
  #settled = new Set<string>();
  /** Resolves when the answers given so far are stored. */
  #stored: Promise<unknown> = Promise.resolve();
  #round: Promise<void> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #delay = FIRST_DELAY_MS;
  #stopped = false;

  constructor(private readonly deps: OutboxDeps) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  readonly getStatus = (): OutboxStatus => this.#status;

  /** Pending answers of one session. */
  readonly pendingOf = (sessionId: string): number =>
    this.#queue.filter((entry) => entry.session.id === sessionId).length;

  /** Called for every outcome, rejected ones too. Returns the function that stops it. */
  onOutcome(listener: (sessionId: string, outcome: AnswerOutcome) => void): () => void {
    this.#outcomeListeners.add(listener);
    return () => this.#outcomeListeners.delete(listener);
  }

  add(session: SessionRef, answer: SubmittedAnswer): void {
    const { idempotencyKey: key } = answer;
    this.#update([...this.#queue, { session, answer, kept: true, ready: false }]);
    const storing = this.deps.store.add(this.deps.userId, session, answer).then((stored) => {
      this.#update(
        this.#queue.map((entry) =>
          entry.answer.idempotencyKey === key ? { session, ...stored, ready: true } : entry,
        ),
      );
    });
    this.#stored = Promise.all([this.#stored, storing]);
    // While failing, the waiting retry takes it along.
    void storing.then(() => (this.#timer === undefined ? this.#send() : undefined));
  }

  /**
   * Takes up the stored answers that are not saved and tries at once: when the app is opened, the
   * network is back, or the page is shown or hidden.
   */
  readonly sync = async (): Promise<void> => {
    this.#stopped = false;
    await this.takeUp();
    await this.flush();
  };

  /** Counts the stored answers that are not saved as pending, without waiting for the server. */
  readonly takeUp = async (): Promise<void> => {
    const unsaved = await this.deps.store.unsaved(this.deps.userId);
    const known = new Set(this.#queue.map((entry) => entry.answer.idempotencyKey));
    const found = unsaved.filter(
      ({ answer: { idempotencyKey: key } }) => !known.has(key) && !this.#settled.has(key),
    );
    if (found.length > 0)
      // They are older than what was given on this page.
      this.#update([
        ...found.map(({ session, answer, onlyOnPage }) => ({
          ...{ session, answer, kept: !onlyOnPage, ready: true },
        })),
        ...this.#queue,
      ]);
  };

  /** Tries at once instead of waiting; resolves when this round is over, and never rejects. */
  readonly flush = async (): Promise<void> => {
    await this.#stored;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    await this.#send();
  };

  /** The learner has read that answers were lost. */
  readonly dismissLost = (): void => this.#update(this.#queue, { lost: 0 });

  /** The learner left the signed-in pages: nothing is sent until `sync`. What is stored stays. */
  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  #update(queue: readonly Entry[], change: Partial<OutboxStatus> = {}): void {
    this.#queue = queue;
    const next = {
      ...this.#status,
      ...change,
      pending: queue.length,
      kept: queue.every((entry) => entry.kept),
    };
    const names = Object.keys(next) as (keyof OutboxStatus)[];
    if (names.some((name) => next[name] !== this.#status[name])) this.#status = next;
    for (const listener of this.#listeners) listener();
  }

  /** One round of requests; a call during a round waits for that one, which takes all along. */
  #send(): Promise<void> {
    return (this.#round ??= this.#sendAll());
  }

  async #sendAll(): Promise<void> {
    // So that `#round` is set before this ends.
    await Promise.resolve();
    /** Sessions that failed in this round, and those whose answers go one by one. */
    const failed = new Set<string>();
    const oneByOne = new Set<string>();
    let signedOut = false;
    while (!this.#stopped && !signedOut) {
      // An answer that is still being stored holds up the later ones of its session.
      const held = new Set(failed);
      const waiting = this.#queue.filter((entry) => {
        if (!entry.ready) held.add(entry.session.id);
        return !held.has(entry.session.id);
      });
      const id = waiting[0]?.session.id;
      if (id === undefined) break;
      const batch = waiting
        .filter((entry) => entry.session.id === id)
        .slice(0, oneByOne.has(id) ? 1 : BATCH)
        .map((entry) => entry.answer);
      try {
        await this.#settle(id, batch, await this.deps.send(id, batch));
      } catch (error) {
        const status = statusOf(error);
        if (status === 400 && batch.length > 1) oneByOne.add(id);
        else if (FINAL.includes(status)) await this.#settle(id, batch, []);
        else {
          failed.add(id);
          signedOut = status === 401;
        }
      }
    }
    // Not later: what is given from here on needs a new round.
    this.#round = undefined;
    if (this.#stopped) return;
    const failing = failed.size > 0 && !signedOut;
    this.#update(this.#queue, { failing, signedOut });
    if (failing) {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => void this.flush(), this.#delay);
      this.#delay = Math.min(this.#delay * 2, MAX_DELAY_MS);
    } else this.#delay = FIRST_DELAY_MS;
  }

  /** The server has answered for good: an answer without an outcome, or a rejected one, is lost. */
  async #settle(
    sessionId: string,
    batch: readonly SubmittedAnswer[],
    outcomes: readonly AnswerOutcome[],
  ): Promise<void> {
    const savedKeys = new Set(
      outcomes.filter((o) => o.status !== 'rejected').map((o) => o.idempotencyKey),
    );
    const keys = batch.map((answer) => answer.idempotencyKey);
    const saved = keys.filter((key) => savedKeys.has(key));
    const dropped = keys.filter((key) => !savedKeys.has(key));
    for (const key of keys) this.#settled.add(key);
    this.#update(
      this.#queue.filter((entry) => !keys.includes(entry.answer.idempotencyKey)),
      { lost: this.#status.lost + dropped.length },
    );
    for (const outcome of outcomes)
      for (const listener of this.#outcomeListeners) listener(sessionId, outcome);
    await this.deps.store.settle(this.deps.userId, sessionId, { saved, dropped });
  }
}
