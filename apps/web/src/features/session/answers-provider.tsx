'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useMe, useSendAnswers } from '../../shared/api';
import { AnswerOutbox, type OutboxStatus } from './answer-outbox';
import { createAnswerStore, type AnswerStore } from './answer-store';

export interface Answers {
  readonly userId: string;
  readonly store: AnswerStore;
  readonly outbox: AnswerOutbox;
}

/** Null outside the signed-in pages. */
export const AnswersContext = createContext<Answers | null>(null);

/** One for the page: without storage it is the only copy, also while the learner signs in again. */
let pageStore: AnswerStore | undefined;

/** On every signed-in page: keeps the learner's answers, and sends what is not saved yet (W11-3). */
export function AnswerKeeper({ children }: { children: ReactNode }) {
  // `AuthGuard` shows its children only once this is loaded.
  const userId = useMe().data?.user.id;
  pageStore ??= createAnswerStore();
  return userId === undefined ? null : (
    <AnswersProvider key={userId} userId={userId} store={pageStore}>
      {children}
    </AnswersProvider>
  );
}

/** For one learner and store; both stay the same as long as it is mounted. */
export function AnswersProvider({
  userId,
  store,
  children,
}: {
  userId: string;
  store: AnswerStore;
  children: ReactNode;
}) {
  const send = useSendAnswers(userId);
  const [outbox] = useState(() => new AnswerOutbox({ userId, store, send }));
  useEffect(() => {
    const sync = () => void outbox.sync();
    sync();
    window.addEventListener('online', sync);
    // Shown or hidden: the last chance before a phone closes the page.
    document.addEventListener('visibilitychange', sync);
    return () => {
      outbox.stop();
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [outbox]);
  const answers = useMemo(() => ({ userId, store, outbox }), [userId, store, outbox]);
  return <AnswersContext.Provider value={answers}>{children}</AnswersContext.Provider>;
}

export function useAnswers(): Answers {
  const answers = useContext(AnswersContext);
  if (!answers) throw new Error('useAnswers needs an AnswerKeeper');
  return answers;
}

export function useOutboxStatus(): OutboxStatus {
  const { outbox } = useAnswers();
  return useSyncExternalStore(outbox.subscribe, outbox.getStatus, outbox.getStatus);
}
